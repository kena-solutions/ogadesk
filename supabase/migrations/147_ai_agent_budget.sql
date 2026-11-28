-- ============================================================
-- 147_ai_agent_budget.sql: an optional monthly AI limit per agent.
--
--   * ai_agents.monthly_token_cap: NULL = no limit. When an agent has used
--     that many tokens this (UTC) month, its auto-replies hand the chat to a
--     person instead of answering ('budget').
--   * ai_reply_log.handoff_reason += 'budget'.
--   * ai_agent_month_tokens(agent): tokens that agent used this month
--     (SECURITY INVOKER: admins see their own workspace via RLS, the server
--     uses the service role).
-- Idempotent.
-- ============================================================

ALTER TABLE public.ai_agents ADD COLUMN IF NOT EXISTS monthly_token_cap integer;
ALTER TABLE public.ai_agents DROP CONSTRAINT IF EXISTS ai_agents_monthly_token_cap_check;
ALTER TABLE public.ai_agents ADD CONSTRAINT ai_agents_monthly_token_cap_check
  CHECK (monthly_token_cap IS NULL OR monthly_token_cap >= 1000);

ALTER TABLE public.ai_reply_log DROP CONSTRAINT IF EXISTS ai_reply_log_handoff_reason_check;
ALTER TABLE public.ai_reply_log ADD CONSTRAINT ai_reply_log_handoff_reason_check
  CHECK (handoff_reason IS NULL OR handoff_reason IN ('model', 'reply_cap', 'tool_approval', 'ungrounded', 'budget'));

CREATE OR REPLACE FUNCTION public.ai_agent_month_tokens(p_agent uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(SUM(total_tokens), 0)::bigint
  FROM ai_usage_log
  WHERE agent_id = p_agent
    AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
$$;
REVOKE ALL ON FUNCTION public.ai_agent_month_tokens(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_agent_month_tokens(uuid) TO authenticated, service_role;
