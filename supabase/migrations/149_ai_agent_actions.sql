-- ============================================================
-- 149_ai_agent_actions.sql: built-in CRM actions an AI agent can take in a chat (tag the customer, save contact
-- details, open a ticket, create a deal), on by default for every agent.
--   * ai_agents.actions: NULL = all actions on. Otherwise {tag_contact: {enabled, tag_ids}, save_contact_details:
--     {enabled}, create_ticket: {enabled}, create_deal: {enabled}}; a missing key means on.
--   * ai_tool_calls.builtin: which built-in action a logged / pending call is (NULL = an integration tool), so an
--     approved ticket or deal can be run without an integration row.
-- Idempotent.
-- ============================================================
ALTER TABLE public.ai_agents ADD COLUMN IF NOT EXISTS actions jsonb;
ALTER TABLE public.ai_agents DROP CONSTRAINT IF EXISTS ai_agents_actions_check;
ALTER TABLE public.ai_agents ADD CONSTRAINT ai_agents_actions_check
  CHECK (actions IS NULL OR jsonb_typeof(actions) = 'object');

ALTER TABLE public.ai_tool_calls ADD COLUMN IF NOT EXISTS builtin text;
ALTER TABLE public.ai_tool_calls DROP CONSTRAINT IF EXISTS ai_tool_calls_builtin_check;
ALTER TABLE public.ai_tool_calls ADD CONSTRAINT ai_tool_calls_builtin_check
  CHECK (builtin IS NULL OR builtin IN ('tag_contact', 'save_contact_details', 'create_ticket', 'create_deal'));
