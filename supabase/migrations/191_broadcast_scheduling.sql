-- ============================================================
-- 191_broadcast_scheduling.sql - scheduled and repeating broadcasts, and monthly broadcast limits
--
--   * broadcasts: what the server needs to send one later without the browser.
--   * broadcast_schedules: a repeating broadcast. Each run becomes an ordinary row in broadcasts.
--   * broadcast_usage + trigger: broadcasts_per_month / broadcast_recipients_per_month are checked
--     when a broadcast first starts sending, whatever started it.
--   * Plan features broadcast_scheduling and broadcast_recurring, on for every plan.
-- Additive and idempotent; safe under the previous code.
-- ============================================================

ALTER TABLE public.broadcasts
  ADD COLUMN IF NOT EXISTS started_at          timestamptz,
  ADD COLUMN IF NOT EXISTS server_delivery     boolean NOT NULL DEFAULT false, -- sent by the scheduler, not a browser tab
  ADD COLUMN IF NOT EXISTS schedule_id         uuid,
  ADD COLUMN IF NOT EXISTS header_media_url    text,
  ADD COLUMN IF NOT EXISTS audience_contact_ids uuid[],
  ADD COLUMN IF NOT EXISTS skip_recent_days    integer CHECK (skip_recent_days BETWEEN 1 AND 365),
  ADD COLUMN IF NOT EXISTS heads_up_sent_at    timestamptz,
  ADD COLUMN IF NOT EXISTS error_message       text;

CREATE TABLE IF NOT EXISTS public.broadcast_schedules (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id             uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name                text NOT NULL,
  template_name       text NOT NULL,
  template_language   text NOT NULL DEFAULT 'en_US',
  template_variables  jsonb,
  header_media_url    text,
  whatsapp_config_id  uuid REFERENCES public.whatsapp_config(id) ON DELETE SET NULL,
  audience_filter     jsonb,
  audience_contact_ids uuid[],
  skip_recent_days    integer CHECK (skip_recent_days BETWEEN 1 AND 365),
  frequency           text NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'contact_date')),
  weekdays            smallint[] NOT NULL DEFAULT '{}',        -- 0 = Sunday
  month_day           smallint CHECK (month_day BETWEEN 1 AND 31), -- past the end of a month = its last day
  date_field_id       uuid REFERENCES public.custom_fields(id) ON DELETE SET NULL,
  days_before         integer NOT NULL DEFAULT 0 CHECK (days_before BETWEEN 0 AND 60),
  send_time           text NOT NULL CHECK (send_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone            text NOT NULL DEFAULT 'UTC',
  ends_on             date,
  max_runs            integer CHECK (max_runs BETWEEN 1 AND 1000),
  run_count           integer NOT NULL DEFAULT 0,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  next_run_at         timestamptz,
  last_run_at         timestamptz,
  heads_up_for        timestamptz,                              -- the run the reminder was sent for
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS broadcast_schedules_account_idx ON public.broadcast_schedules (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS broadcast_schedules_due_idx ON public.broadcast_schedules (next_run_at) WHERE status = 'active';

DROP TRIGGER IF EXISTS set_updated_at ON public.broadcast_schedules;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.broadcast_schedules
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Members read; every write goes through the API (which checks the role and the plan).
ALTER TABLE public.broadcast_schedules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS broadcast_schedules_select ON public.broadcast_schedules;
CREATE POLICY broadcast_schedules_select ON public.broadcast_schedules
  FOR SELECT USING (is_account_member(account_id));
REVOKE INSERT, UPDATE, DELETE ON public.broadcast_schedules FROM anon, authenticated;
GRANT SELECT ON public.broadcast_schedules TO authenticated;
GRANT ALL ON public.broadcast_schedules TO service_role;
SELECT public.enforce_workspace_scope('public.broadcast_schedules'::regclass);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'broadcasts_schedule_id_fkey') THEN
    ALTER TABLE public.broadcasts ADD CONSTRAINT broadcasts_schedule_id_fkey
      FOREIGN KEY (schedule_id) REFERENCES public.broadcast_schedules(id) ON DELETE SET NULL;
  END IF;
END $$;
-- One broadcast per run, however many cron ticks overlap.
CREATE UNIQUE INDEX IF NOT EXISTS broadcasts_schedule_run_idx ON public.broadcasts (schedule_id, scheduled_at) WHERE schedule_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS broadcasts_server_due_idx ON public.broadcasts (status, scheduled_at) WHERE server_delivery;
CREATE INDEX IF NOT EXISTS broadcast_recipients_contact_sent_idx ON public.broadcast_recipients (contact_id, sent_at) WHERE sent_at IS NOT NULL;

-- ------------------------------------------------------------
-- Monthly limits. The ledger has no foreign key to broadcasts, so deleting a sent broadcast does not
-- give its allowance back.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.broadcast_usage (
  broadcast_id uuid PRIMARY KEY,
  account_id   uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  recipients   integer NOT NULL DEFAULT 0,
  started_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS broadcast_usage_account_idx ON public.broadcast_usage (account_id, started_at);
ALTER TABLE public.broadcast_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.broadcast_usage FROM anon, authenticated;
GRANT ALL ON public.broadcast_usage TO service_role;

-- Backfill before the trigger exists: this month's sends count towards this month.
INSERT INTO public.broadcast_usage (broadcast_id, account_id, recipients, started_at)
SELECT id, account_id, COALESCE(total_recipients, 0), created_at
  FROM public.broadcasts
 WHERE status NOT IN ('draft', 'scheduled')
   AND created_at >= (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
ON CONFLICT (broadcast_id) DO NOTHING;

UPDATE public.broadcasts SET started_at = created_at
 WHERE started_at IS NULL AND status NOT IN ('draft', 'scheduled');

-- The plan value in force for a workspace: its override, else its plan (a lapsed one counts as free).
-- NULL = unlimited. Mirrors getEntitlements in src/lib/billing/entitlements.ts.
CREATE OR REPLACE FUNCTION public.broadcast_plan_limit(p_account uuid, p_key text)
RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  s public.account_subscriptions%ROWTYPE;
  v_limits jsonb;
BEGIN
  SELECT * INTO s FROM public.account_subscriptions WHERE account_id = p_account;
  IF s.limit_overrides ? p_key THEN RETURN (s.limit_overrides ->> p_key)::bigint; END IF;
  SELECT limits INTO v_limits FROM public.plans
   WHERE id = CASE WHEN s.account_id IS NULL OR s.status IN ('canceled', 'past_due') THEN 'free' ELSE s.plan_id END;
  RETURN (v_limits ->> p_key)::bigint;
END;
$$;
REVOKE ALL ON FUNCTION public.broadcast_plan_limit(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.broadcast_plan_limit(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_broadcast_limit()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_count_limit bigint;
  v_recipient_limit bigint;
  v_count bigint;
  v_recipients bigint;
  v_new bigint := COALESCE(NEW.total_recipients, 0);
BEGIN
  -- started_at is ours: a client can neither set nor clear it.
  NEW.started_at := CASE WHEN TG_OP = 'UPDATE' THEN OLD.started_at ELSE NULL END;
  IF NEW.status <> 'sending' OR NEW.started_at IS NOT NULL THEN RETURN NEW; END IF;

  -- One at a time per workspace, so two sends cannot both take the last slot.
  PERFORM pg_advisory_xact_lock(hashtext('broadcast_limit:' || NEW.account_id::text));
  SELECT count(*), COALESCE(sum(recipients), 0) INTO v_count, v_recipients
    FROM public.broadcast_usage
   WHERE account_id = NEW.account_id AND started_at >= v_month AND broadcast_id <> NEW.id;

  v_count_limit := public.broadcast_plan_limit(NEW.account_id, 'broadcasts_per_month');
  IF v_count_limit IS NOT NULL AND v_count >= v_count_limit THEN
    RAISE EXCEPTION 'plan_limit:broadcasts_per_month:% - monthly broadcast limit reached for your plan', v_count_limit
      USING ERRCODE = 'check_violation';
  END IF;
  v_recipient_limit := public.broadcast_plan_limit(NEW.account_id, 'broadcast_recipients_per_month');
  IF v_recipient_limit IS NOT NULL AND v_recipients + v_new > v_recipient_limit THEN
    RAISE EXCEPTION 'plan_limit:broadcast_recipients_per_month:% - monthly broadcast recipient limit reached for your plan', v_recipient_limit
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.started_at := now();
  INSERT INTO public.broadcast_usage (broadcast_id, account_id, recipients)
  VALUES (NEW.id, NEW.account_id, v_new)
  ON CONFLICT (broadcast_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS broadcasts_enforce_limit ON public.broadcasts;
CREATE TRIGGER broadcasts_enforce_limit BEFORE INSERT OR UPDATE ON public.broadcasts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_broadcast_limit();

-- ------------------------------------------------------------
-- Plan features and notification types
-- ------------------------------------------------------------
UPDATE public.plans
   SET features = jsonb_build_object('broadcast_scheduling', true, 'broadcast_recurring', true) || features;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type = ANY (ARRAY['conversation_assigned'::text, 'form_submission'::text, 'trial_ending'::text, 'trial_ended'::text, 'trial_started'::text,
                           'plan_archived'::text, 'plan_restored'::text, 'ai_handoff'::text,
                           'template_approved'::text, 'template_rejected'::text, 'template_submit_failed'::text,
                           'template_status'::text, 'customer_promise_due'::text,
                           'broadcast_upcoming'::text, 'broadcast_skipped'::text]));
