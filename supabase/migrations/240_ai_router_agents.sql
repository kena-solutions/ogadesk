-- ============================================================
-- 240_ai_router_agents.sql: classifier ("router") agents, and changing the default agent.
--
--   ai_agents.kind     'agent' answers customers; 'router' only picks which agent answers.
--   ai_agents.router   { agent_ids: uuid[], fallback_agent_id: uuid }; NULL/empty = any agent.
--   conversations.ai_routed_agent_id / ai_routed_at
--                      the router's pick for the chat, kept apart from ai_agent_id (a teammate's choice).
--                      Cleared when the chat is closed; the app re-asks after 24 quiet hours.
--
-- Safe while the previous app version is serving: every column has a default or is nullable. Idempotent.
-- ============================================================

ALTER TABLE public.ai_agents ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'agent';
ALTER TABLE public.ai_agents DROP CONSTRAINT IF EXISTS ai_agents_kind_check;
ALTER TABLE public.ai_agents ADD CONSTRAINT ai_agents_kind_check CHECK (kind IN ('agent', 'router'));
ALTER TABLE public.ai_agents ADD COLUMN IF NOT EXISTS router jsonb;
ALTER TABLE public.ai_agents DROP CONSTRAINT IF EXISTS ai_agents_router_check;
ALTER TABLE public.ai_agents ADD CONSTRAINT ai_agents_router_check
  CHECK (router IS NULL OR jsonb_typeof(router) = 'object');

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS ai_routed_agent_id uuid REFERENCES public.ai_agents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ai_routed_at timestamptz;

-- A closed chat that comes back is a new question: the router decides again.
CREATE OR REPLACE FUNCTION public.clear_ai_route_on_close()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.ai_routed_agent_id := NULL;
  NEW.ai_routed_at := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS conversations_clear_ai_route ON public.conversations;
CREATE TRIGGER conversations_clear_ai_route
  BEFORE UPDATE OF status ON public.conversations
  FOR EACH ROW
  WHEN (NEW.status = 'closed' AND OLD.status IS DISTINCT FROM 'closed')
  EXECUTE FUNCTION public.clear_ai_route_on_close();

-- Move the default flag in one transaction (ai_agents_one_default_idx allows one per workspace).
CREATE OR REPLACE FUNCTION public.set_default_ai_agent(p_account uuid, p_agent uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND NOT public.is_account_member(p_account, 'admin') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  -- Serialise two people choosing at once.
  PERFORM 1 FROM ai_agents WHERE account_id = p_account FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM ai_agents WHERE id = p_agent AND account_id = p_account AND is_active) THEN
    RETURN false;
  END IF;
  UPDATE ai_agents SET is_default = false WHERE account_id = p_account AND is_default AND id <> p_agent;
  UPDATE ai_agents SET is_default = true WHERE id = p_agent AND NOT is_default;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.set_default_ai_agent(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_default_ai_agent(uuid, uuid) TO authenticated, service_role;

-- 097's mirror of the old single-config settings must not write a prompt or reply settings onto a router.
CREATE OR REPLACE FUNCTION public.sync_default_ai_agent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO ai_agents (
      account_id, created_by, name, is_default, system_prompt,
      auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id,
      channels, knowledge_mode
    )
    SELECT NEW.account_id, NEW.created_by, 'Default agent', true, NEW.system_prompt,
           NEW.auto_reply_enabled, NEW.auto_reply_max_per_conversation, NEW.handoff_agent_id,
           ARRAY['whatsapp', 'web_chat']::text[], 'all'
    WHERE NOT EXISTS (
      SELECT 1 FROM ai_agents a WHERE a.account_id = NEW.account_id AND a.is_default
    );
    RETURN NEW;
  END IF;

  UPDATE ai_agents a
  SET system_prompt = NEW.system_prompt,
      auto_reply_enabled = NEW.auto_reply_enabled,
      auto_reply_max_per_conversation = NEW.auto_reply_max_per_conversation,
      handoff_agent_id = NEW.handoff_agent_id
  WHERE a.account_id = NEW.account_id
    AND a.is_default
    AND a.kind = 'agent'
    AND (
      NEW.system_prompt IS DISTINCT FROM OLD.system_prompt
      OR NEW.auto_reply_enabled IS DISTINCT FROM OLD.auto_reply_enabled
      OR NEW.auto_reply_max_per_conversation IS DISTINCT FROM OLD.auto_reply_max_per_conversation
      OR NEW.handoff_agent_id IS DISTINCT FROM OLD.handoff_agent_id
    );
  RETURN NEW;
END;
$$;

-- The router's own model call is logged as 'routing'.
ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'playground', 'embed', 'assistant', 'auto_tag', 'template_check', 'email_template', 'routing'));
