-- ============================================================
-- 151_ai_assistant.sql — the in-app AI assistant (named by the admin's default persona).
--
--   1. public.ai_public_name()          the assistant's display name only (safe for anon: marketing footer).
--   2. api_keys.managed_by              hidden per-user keys the assistant (and OAuth connectors) act through.
--   3. assistant_* tables               conversations, messages, pending approvals, audit trail.
--   4. ai_usage_log.mode += 'assistant' spend is attributable to the assistant.
--   5. public.assistant_credit_status() paid plans use their AI credits; others get a small monthly trial.
--
-- Idempotent.
-- ============================================================

-- ---- 1. the name (and nothing else) ----
CREATE OR REPLACE FUNCTION public.ai_public_name()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  SELECT nullif(btrim(persona_name), '') FROM admin.ai_settings WHERE id = 1
$$;
REVOKE ALL ON FUNCTION public.ai_public_name() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ai_public_name() TO anon, authenticated, service_role;

-- ---- 2. managed keys ----
ALTER TABLE public.api_keys ADD COLUMN IF NOT EXISTS managed_by text;
ALTER TABLE public.api_keys DROP CONSTRAINT IF EXISTS api_keys_managed_by_check;
ALTER TABLE public.api_keys ADD CONSTRAINT api_keys_managed_by_check CHECK (managed_by IS NULL OR managed_by IN ('assistant', 'oauth'));
-- One live assistant key per (workspace, user).
CREATE UNIQUE INDEX IF NOT EXISTS api_keys_assistant_one_per_user
  ON public.api_keys (account_id, created_by) WHERE managed_by = 'assistant' AND revoked_at IS NULL;

-- ---- 3. conversations ----
CREATE TABLE IF NOT EXISTS public.assistant_conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_conversations_user_idx ON public.assistant_conversations (account_id, user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.assistant_messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES public.assistant_conversations(id) ON DELETE CASCADE,
  account_id       uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  role             text NOT NULL CHECK (role IN ('user', 'assistant')),
  -- [{type:'text',text}|{type:'image',url}|{type:'tool',name,status,summary,link?}|{type:'approval',id}|{type:'notice',kind}]
  parts            jsonb NOT NULL DEFAULT '[]'::jsonb,
  feedback         smallint CHECK (feedback IN (-1, 1)),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_messages_conv_idx ON public.assistant_messages (conversation_id, created_at);

-- A risky action the assistant wants to take, waiting for the user's Approve/Cancel.
CREATE TABLE IF NOT EXISTS public.assistant_approvals (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES public.assistant_conversations(id) ON DELETE CASCADE,
  account_id       uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool             text NOT NULL,
  args             jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary          text NOT NULL DEFAULT '',
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'failed', 'expired')),
  result           jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  decided_at       timestamptz
);
CREATE INDEX IF NOT EXISTS assistant_approvals_conv_idx ON public.assistant_approvals (conversation_id, created_at);

-- Who/what changed the workspace through the assistant (arguments are redacted by the app before they land here).
CREATE TABLE IF NOT EXISTS public.assistant_audit (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  conversation_id  uuid REFERENCES public.assistant_conversations(id) ON DELETE SET NULL,
  tool             text NOT NULL,
  args             jsonb NOT NULL DEFAULT '{}'::jsonb,
  ok               boolean NOT NULL,
  error            text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_audit_account_idx ON public.assistant_audit (account_id, created_at DESC);

ALTER TABLE public.assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_audit ENABLE ROW LEVEL SECURITY;

-- Reads: your own chats only (writes come from the server with the service role).
DROP POLICY IF EXISTS assistant_conversations_select ON public.assistant_conversations;
CREATE POLICY assistant_conversations_select ON public.assistant_conversations FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.is_account_member(account_id, 'viewer'));
DROP POLICY IF EXISTS assistant_conversations_delete ON public.assistant_conversations;
CREATE POLICY assistant_conversations_delete ON public.assistant_conversations FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND public.is_account_member(account_id, 'viewer'));
DROP POLICY IF EXISTS assistant_messages_select ON public.assistant_messages;
CREATE POLICY assistant_messages_select ON public.assistant_messages FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.assistant_conversations c WHERE c.id = conversation_id AND c.user_id = auth.uid()));
DROP POLICY IF EXISTS assistant_messages_feedback ON public.assistant_messages;
CREATE POLICY assistant_messages_feedback ON public.assistant_messages FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.assistant_conversations c WHERE c.id = conversation_id AND c.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.assistant_conversations c WHERE c.id = conversation_id AND c.user_id = auth.uid()));
DROP POLICY IF EXISTS assistant_approvals_select ON public.assistant_approvals;
CREATE POLICY assistant_approvals_select ON public.assistant_approvals FOR SELECT TO authenticated
  USING (user_id = auth.uid());
DROP POLICY IF EXISTS assistant_audit_select ON public.assistant_audit;
CREATE POLICY assistant_audit_select ON public.assistant_audit FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'admin'));

-- Every workspace is fully separate (migration 125): a person only ever sees the active workspace's rows.
SELECT public.enforce_workspace_scope('public.assistant_conversations'::regclass);
SELECT public.enforce_workspace_scope('public.assistant_messages'::regclass);
SELECT public.enforce_workspace_scope('public.assistant_approvals'::regclass);
SELECT public.enforce_workspace_scope('public.assistant_audit'::regclass);

-- ---- 4. spend attribution ----
ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check CHECK (mode IN ('auto_reply', 'draft', 'playground', 'assistant'));

-- ---- 5. credits: paid plans use their AI credits (shared pool); everyone else gets a small monthly trial ----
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
  -- On a plan with AI credits the assistant draws from the same pool as the agents.
  IF (paid ->> 'reason') IS DISTINCT FROM 'plan_feature' AND (paid ->> 'limit') IS DISTINCT FROM '0' THEN
    RETURN paid || jsonb_build_object('trial', false);
  END IF;
  SELECT * INTO sub FROM account_subscriptions WHERE account_id = p_account;
  v_plan := CASE WHEN sub.account_id IS NOT NULL AND sub.status IN ('active', 'trialing') THEN sub.plan_id ELSE 'free' END;
  SELECT coalesce(limits, '{}'::jsonb) INTO v_limits FROM plans WHERE id = v_plan;
  v_trial := coalesce((v_limits ->> 'assistant_trial_tokens')::numeric, 0);
  SELECT coalesce(sum(total_tokens), 0) INTO v_used FROM ai_usage_log
   WHERE account_id = p_account AND source = 'platform' AND mode = 'assistant'
     AND created_at >= date_trunc('month', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc';
  RETURN jsonb_build_object(
    'allowed', v_used < v_trial, 'reason', CASE WHEN v_used < v_trial THEN NULL ELSE 'credits_exhausted' END, 'plan', v_plan, 'trial', true,
    'used', v_used, 'limit', v_trial, 'remaining', greatest(v_trial - v_used, 0),
    'percent', CASE WHEN v_trial <= 0 THEN 100 ELSE least(100, floor(v_used * 100 / v_trial)) END);
END $$;
REVOKE ALL ON FUNCTION public.assistant_credit_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_credit_status(uuid) TO authenticated, service_role;

-- Starting trial for the free plan (editable in the admin Plans page); only where the key is not set yet.
UPDATE public.plans SET limits = limits || jsonb_build_object('assistant_trial_tokens', 30000)
 WHERE id = 'free' AND NOT (limits ? 'assistant_trial_tokens');
