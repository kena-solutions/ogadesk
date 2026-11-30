-- One-off AI credit top-ups granted by the platform admin. A grant adds tokens on top of the plan allowance (or the
-- per-business override) while it has not expired; by default it lasts to the end of the following month so a late-month
-- top-up is not lost. Usage is still counted per month against the pooled limit. Unlimited plans stay unlimited.
CREATE TABLE IF NOT EXISTS admin.ai_credit_grants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  tokens      bigint NOT NULL CHECK (tokens > 0),
  reason      text NOT NULL,
  granted_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT ((date_trunc('month', now() AT TIME ZONE 'utc') + interval '2 months') AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ai_credit_grants_account_idx ON admin.ai_credit_grants (account_id, expires_at);
ALTER TABLE admin.ai_credit_grants ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON admin.ai_credit_grants TO ogadesk_admin_api, service_role;

CREATE OR REPLACE FUNCTION public.ai_credit_grant_tokens(p_account uuid)
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$ SELECT coalesce(sum(tokens), 0)::bigint FROM admin.ai_credit_grants WHERE account_id = p_account AND expires_at > now() $$;
REVOKE ALL ON FUNCTION public.ai_credit_grant_tokens(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_credit_grant_tokens(uuid) TO service_role, ogadesk_admin_api;

CREATE OR REPLACE FUNCTION public.ai_credit_status(p_account uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
DECLARE
  sub account_subscriptions%ROWTYPE;
  v_plan text;
  v_plan_row plans%ROWTYPE;
  v_limits jsonb;
  v_feats jsonb;
  v_raw jsonb;
  v_limit numeric;
  v_unlimited boolean := false;
  v_used bigint;
  v_feature boolean;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_account_member(p_account, 'viewer') THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'not_member');
  END IF;
  SELECT * INTO sub FROM account_subscriptions WHERE account_id = p_account;
  v_plan := CASE WHEN sub.account_id IS NOT NULL AND sub.status IN ('active', 'trialing') THEN sub.plan_id ELSE 'free' END;
  SELECT * INTO v_plan_row FROM plans WHERE id = v_plan;
  v_limits := coalesce(v_plan_row.limits, '{}'::jsonb);
  v_feats := coalesce(v_plan_row.features, '{}'::jsonb) || coalesce(CASE WHEN v_plan = sub.plan_id THEN sub.feature_overrides END, '{}'::jsonb);
  v_raw := CASE WHEN CASE WHEN v_plan = sub.plan_id THEN sub.limit_overrides ? 'ai_tokens_per_month' ELSE false END
                THEN sub.limit_overrides -> 'ai_tokens_per_month'
                ELSE v_limits -> 'ai_tokens_per_month' END;
  v_feature := coalesce((v_feats ->> 'ai_assistant')::boolean, false);
  IF NOT v_feature THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'plan_feature', 'plan', v_plan, 'used', 0, 'limit', 0, 'remaining', 0, 'percent', 100);
  END IF;
  IF v_raw IS NULL THEN v_limit := 0;
  ELSIF jsonb_typeof(v_raw) = 'null' THEN v_unlimited := true; v_limit := NULL;
  ELSE v_limit := (v_raw #>> '{}')::numeric; END IF;
  SELECT coalesce(sum(total_tokens), 0) INTO v_used FROM ai_usage_log
   WHERE account_id = p_account AND source = 'platform' AND created_at >= date_trunc('month', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc';
  IF v_unlimited THEN
    RETURN jsonb_build_object('allowed', true, 'reason', NULL, 'plan', v_plan, 'used', v_used, 'limit', NULL, 'remaining', NULL, 'percent', 0);
  END IF;
  v_limit := v_limit + public.ai_credit_grant_tokens(p_account);
  RETURN jsonb_build_object(
    'allowed', v_used < v_limit, 'reason', CASE WHEN v_used < v_limit THEN NULL ELSE 'credits_exhausted' END, 'plan', v_plan,
    'used', v_used, 'limit', v_limit, 'remaining', greatest(v_limit - v_used, 0),
    'percent', CASE WHEN v_limit <= 0 THEN 100 ELSE least(100, floor(v_used * 100 / v_limit)) END);
END $$;

-- The assistant's free trial pool also grows with a grant (workspaces on plans without AI credits).
CREATE OR REPLACE FUNCTION public.assistant_credit_status(p_account uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
DECLARE
  paid jsonb;
  sub account_subscriptions%ROWTYPE;
  v_plan text;
  v_limits jsonb;
  v_trial numeric;
  v_used bigint;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_account_member(p_account, 'viewer') THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'not_member');
  END IF;
  paid := public.ai_credit_status(p_account);
  IF (paid ->> 'reason') IS DISTINCT FROM 'plan_feature' AND (paid ->> 'limit') IS DISTINCT FROM '0' THEN
    RETURN paid || jsonb_build_object('trial', false);
  END IF;
  SELECT * INTO sub FROM account_subscriptions WHERE account_id = p_account;
  v_plan := CASE WHEN sub.account_id IS NOT NULL AND sub.status IN ('active', 'trialing') THEN sub.plan_id ELSE 'free' END;
  SELECT coalesce(limits, '{}'::jsonb) INTO v_limits FROM plans WHERE id = v_plan;
  v_trial := coalesce((v_limits ->> 'assistant_trial_tokens')::numeric, 0) + public.ai_credit_grant_tokens(p_account);
  SELECT coalesce(sum(total_tokens), 0) INTO v_used FROM ai_usage_log
   WHERE account_id = p_account AND source = 'platform' AND mode = 'assistant'
     AND created_at >= date_trunc('month', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc';
  RETURN jsonb_build_object(
    'allowed', v_used < v_trial, 'reason', CASE WHEN v_used < v_trial THEN NULL ELSE 'credits_exhausted' END, 'plan', v_plan, 'trial', true,
    'used', v_used, 'limit', v_trial, 'remaining', greatest(v_trial - v_used, 0),
    'percent', CASE WHEN v_trial <= 0 THEN 100 ELSE least(100, floor(v_used * 100 / v_trial)) END);
END $$;

DROP POLICY IF EXISTS admin_api_all ON admin.ai_credit_grants;
CREATE POLICY admin_api_all ON admin.ai_credit_grants FOR ALL TO ogadesk_admin_api USING (true) WITH CHECK (true);
