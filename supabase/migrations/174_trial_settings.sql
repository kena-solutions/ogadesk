-- ============================================================
-- 174_trial_settings.sql — one place to control free trials, and what happens when they end
--
--   admin.trial_settings (single row)
--     end_action        fallback = move to fallback_plan_id; block = move to the cheapest plan AND show a
--                       "choose a plan to continue" paywall until they pay (data is kept)
--     fallback_plan_id  null = the cheapest active plan (Free today)
--     email_days        "trial ending" email once a day for the last N days (0 = none)
--   trial_grants.source          chosen (pricing-page plan) | default (the signup trial plan was applied)
--   account_subscriptions.locked_at / trial_last_emailed_on
--   payment_sweep()              ends trials by end_action; returns the action per ended trial
--   trials_ending(p_days)        one row per trial not yet emailed today
--   account_paywall_gate(acct)   {locked, message}; the app fails open on any error
--   grant_trial(..., p_source)   stores the source
--   trigger                      a payment (status active + billing interval) lifts the paywall
-- Nothing changes until an admin picks "block": the default end action is the old behaviour. Idempotent.
-- ============================================================
CREATE TABLE IF NOT EXISTS admin.trial_settings (
  id               integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  end_action       text NOT NULL DEFAULT 'fallback' CHECK (end_action IN ('fallback', 'block')),
  fallback_plan_id text REFERENCES public.plans(id) ON DELETE SET NULL,
  email_days       integer NOT NULL DEFAULT 3 CHECK (email_days BETWEEN 0 AND 30),
  updated_by       uuid REFERENCES admin.admin_users(id) ON DELETE SET NULL,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
INSERT INTO admin.trial_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE admin.trial_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin.trial_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON admin.trial_settings TO ogadesk_admin_api;
DROP POLICY IF EXISTS admin_api_all ON admin.trial_settings;
CREATE POLICY admin_api_all ON admin.trial_settings FOR ALL TO ogadesk_admin_api USING (true) WITH CHECK (true);

-- The admin API changes the trial plan, days and the one default-for-signup plan.
GRANT UPDATE (trial_days, trial_on_signup) ON public.plans TO ogadesk_admin_api;

ALTER TABLE public.trial_grants ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'chosen' CHECK (source IN ('chosen', 'default'));
ALTER TABLE public.account_subscriptions
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS trial_last_emailed_on date;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type = ANY (ARRAY['conversation_assigned'::text, 'form_submission'::text, 'trial_ending'::text, 'trial_ended'::text, 'trial_started'::text,
                           'plan_archived'::text, 'plan_restored'::text, 'ai_handoff'::text,
                           'template_approved'::text, 'template_rejected'::text, 'template_submit_failed'::text,
                           'template_status'::text]));

-- The cheapest active plan: lowest monthly price, then display order.
CREATE OR REPLACE FUNCTION public.cheapest_plan_id()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT id FROM plans WHERE is_active ORDER BY price_monthly, sort_order, id LIMIT 1 $$;
REVOKE ALL ON FUNCTION public.cheapest_plan_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cheapest_plan_id() TO service_role, ogadesk_admin_api;

-- grant_trial with the source of the plan. The old 3-argument form stays as a wrapper.
DROP FUNCTION IF EXISTS public.grant_trial(uuid, uuid, text);
CREATE OR REPLACE FUNCTION public.grant_trial(p_account uuid, p_user uuid, p_plan text, p_source text DEFAULT 'chosen')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_plan plans%ROWTYPE;
  v_email text;
  v_norm text;
  v_sub account_subscriptions%ROWTYPE;
  v_ends timestamptz;
BEGIN
  SELECT * INTO v_plan FROM plans WHERE id = p_plan AND is_active;
  IF NOT FOUND OR v_plan.id = 'free' THEN RETURN jsonb_build_object('granted', false, 'reason', 'unknown_plan'); END IF;
  IF v_plan.trial_days <= 0 THEN RETURN jsonb_build_object('granted', false, 'reason', 'no_trial'); END IF;
  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = p_account AND owner_user_id = p_user) THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'not_owner');
  END IF;
  SELECT * INTO v_sub FROM account_subscriptions WHERE account_id = p_account FOR UPDATE;
  IF NOT FOUND OR v_sub.plan_id <> 'free' OR v_sub.status <> 'active' THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'not_free');
  END IF;
  SELECT email INTO v_email FROM auth.users WHERE id = p_user;
  v_norm := public.normalize_email(v_email);
  IF v_norm = '' OR EXISTS (SELECT 1 FROM trial_grants WHERE user_id = p_user OR email_norm = v_norm) THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'already_used');
  END IF;

  v_ends := now() + make_interval(days => v_plan.trial_days);
  BEGIN
    INSERT INTO trial_grants (user_id, email_norm, account_id, plan_id, ends_at, source)
    VALUES (p_user, v_norm, p_account, p_plan, v_ends, CASE WHEN p_source = 'default' THEN 'default' ELSE 'chosen' END);
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'already_used');
  END;
  UPDATE account_subscriptions
     SET plan_id = p_plan, status = 'trialing', billing_interval = NULL, current_period_end = v_ends, auto_renew = false,
         provider = NULL, payment_instance_id = NULL, renewal_reminded_at = NULL, trial_ended_at = NULL,
         locked_at = NULL, trial_last_emailed_on = NULL
   WHERE account_id = p_account;
  RETURN jsonb_build_object('granted', true, 'planId', p_plan, 'days', v_plan.trial_days, 'endsAt', v_ends, 'source', CASE WHEN p_source = 'default' THEN 'default' ELSE 'chosen' END);
END $$;
REVOKE ALL ON FUNCTION public.grant_trial(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_trial(uuid, uuid, text, text) TO service_role;

-- Trials that end within p_days and have not been emailed today (one email a day).
CREATE OR REPLACE FUNCTION public.trials_ending(p_days integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('accountId', account_id, 'planId', plan_id, 'endsAt', current_period_end)), '[]'::jsonb)
    FROM account_subscriptions
   WHERE status = 'trialing' AND coalesce(p_days, 0) > 0
     AND (trial_last_emailed_on IS NULL OR trial_last_emailed_on < current_date)
     AND current_period_end > now() AND current_period_end <= now() + make_interval(days => p_days)
$$;

CREATE OR REPLACE FUNCTION public.trial_reminded(p_account uuid)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE account_subscriptions SET trial_last_emailed_on = current_date, renewal_reminded_at = now()
   WHERE account_id = p_account AND status = 'trialing'
$$;

-- {locked, message}. A signed-in caller only learns about their own workspace; server code can ask about any.
CREATE OR REPLACE FUNCTION public.account_paywall_gate(p_account uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_locked timestamptz;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_account_member(p_account, 'viewer') THEN
    RETURN jsonb_build_object('locked', false, 'message', NULL);
  END IF;
  SELECT locked_at INTO v_locked FROM account_subscriptions WHERE account_id = p_account;
  IF v_locked IS NULL THEN RETURN jsonb_build_object('locked', false, 'message', NULL); END IF;
  RETURN jsonb_build_object('locked', true, 'message', 'Your free trial has ended. Choose a plan to continue. Nothing has been deleted.');
END $$;
REVOKE ALL ON FUNCTION public.account_paywall_gate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_paywall_gate(uuid) TO authenticated, service_role, ogadesk_admin_api;

-- A payment (active + a billing interval) lifts the paywall, whichever path activated the subscription.
CREATE OR REPLACE FUNCTION public.lift_paywall_on_payment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.locked_at IS NOT NULL AND NEW.status = 'active' AND NEW.billing_interval IS NOT NULL THEN NEW.locked_at := NULL; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS account_subscriptions_lift_paywall ON public.account_subscriptions;
CREATE TRIGGER account_subscriptions_lift_paywall BEFORE UPDATE ON public.account_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.lift_paywall_on_payment();

-- Trials whose days are up follow the admin's end action. The app emails and notifies from `endedTrials`.
CREATE OR REPLACE FUNCTION public.payment_sweep()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'admin'
AS $function$
DECLARE
  s admin.payment_settings%ROWTYPE;
  t admin.trial_settings%ROWTYPE;
  v_target text;
  n_expired int;
  n_past_due int;
  v_ended jsonb;
BEGIN
  SELECT * INTO s FROM admin.payment_settings WHERE id = 1;
  SELECT * INTO t FROM admin.trial_settings WHERE id = 1;
  UPDATE checkout_sessions SET status = 'expired', completed_at = now()
   WHERE status IN ('pending', 'redirected', 'awaiting_transfer') AND expires_at IS NOT NULL AND expires_at < now();
  GET DIAGNOSTICS n_expired = ROW_COUNT;
  UPDATE account_subscriptions SET status = 'past_due'
   WHERE status = 'active' AND plan_id <> 'free' AND current_period_end IS NOT NULL
     AND current_period_end + make_interval(days => coalesce(s.grace_days, 3)) < now();
  GET DIAGNOSTICS n_past_due = ROW_COUNT;

  IF t.end_action = 'fallback' AND t.fallback_plan_id IS NOT NULL AND EXISTS (SELECT 1 FROM plans WHERE id = t.fallback_plan_id AND is_active) THEN
    v_target := t.fallback_plan_id;
  ELSE
    v_target := coalesce(public.cheapest_plan_id(), 'free');
  END IF;

  WITH due AS (
    SELECT account_id, plan_id FROM account_subscriptions
     WHERE status = 'trialing' AND current_period_end IS NOT NULL AND current_period_end < now() FOR UPDATE
  ), upd AS (
    UPDATE account_subscriptions a SET plan_id = v_target, status = 'active', billing_interval = NULL, current_period_end = NULL,
           auto_renew = false, provider = NULL, payment_instance_id = NULL, renewal_reminded_at = NULL, trial_ended_at = now(),
           locked_at = CASE WHEN t.end_action = 'block' THEN now() END
      FROM due WHERE a.account_id = due.account_id RETURNING due.account_id, due.plan_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('accountId', account_id, 'planId', plan_id, 'action', coalesce(t.end_action, 'fallback'), 'movedTo', v_target)), '[]'::jsonb)
    INTO v_ended FROM upd;
  RETURN jsonb_build_object('expired', n_expired, 'pastDue', n_past_due, 'endedTrials', v_ended);
END $function$;

-- What the app needs to know about the trial (email days, end action); no secrets.
CREATE OR REPLACE FUNCTION public.trial_checkout_settings()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$ SELECT jsonb_build_object('endAction', end_action, 'fallbackPlanId', fallback_plan_id, 'emailDays', email_days) FROM admin.trial_settings WHERE id = 1 $$;
REVOKE ALL ON FUNCTION public.trial_checkout_settings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trial_checkout_settings() TO service_role;
