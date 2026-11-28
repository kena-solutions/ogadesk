-- ============================================================
-- 146_ai_agent_simple_setup.sql: one "agent is on" switch, no reply limit by default.
--
--   * ai_agents.auto_reply_max_per_conversation: NULL = unlimited (the new default).
--     Agents keep the number they already have; a set number is now 1-100.
--   * An agent that is on answers customers by itself (and drafts for the team):
--     existing active agents that were "drafts only" are switched to auto-reply.
--   * Business-hours routing rules are retired (the setting is gone from the UI);
--     strip them so no hidden rule keeps an agent from being picked.
-- Idempotent.
-- ============================================================

ALTER TABLE public.ai_agents ALTER COLUMN auto_reply_max_per_conversation DROP NOT NULL;
ALTER TABLE public.ai_agents ALTER COLUMN auto_reply_max_per_conversation SET DEFAULT NULL;
ALTER TABLE public.ai_agents DROP CONSTRAINT IF EXISTS ai_agents_auto_reply_max_per_conversation_check;
ALTER TABLE public.ai_agents ADD CONSTRAINT ai_agents_auto_reply_max_per_conversation_check
  CHECK (auto_reply_max_per_conversation IS NULL OR auto_reply_max_per_conversation BETWEEN 1 AND 100);

UPDATE public.ai_agents SET auto_reply_enabled = true WHERE is_active AND NOT auto_reply_enabled;

UPDATE public.ai_agents
SET routing = NULLIF(routing - 'hours', '{}'::jsonb)
WHERE routing IS NOT NULL AND routing ? 'hours';
