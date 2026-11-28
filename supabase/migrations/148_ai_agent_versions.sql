-- ============================================================
-- 148_ai_agent_versions.sql: a history of an agent's setup, so a change can be undone.
--   One row = the agent's setup *before* a change (instructions, persona, model, name, knowledge, reply settings),
--   written by the app when those fields change. Restoring a row is itself a change, so it is undoable too.
--   Admins read and write; the last 30 per agent are kept (trigger).
-- Idempotent.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.ai_agent_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  agent_id   uuid NOT NULL REFERENCES public.ai_agents(id) ON DELETE CASCADE,
  snapshot   jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_agent_versions_agent_idx ON public.ai_agent_versions (agent_id, created_at DESC);

ALTER TABLE public.ai_agent_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_agent_versions_select ON public.ai_agent_versions;
CREATE POLICY ai_agent_versions_select ON public.ai_agent_versions FOR SELECT
  USING (public.is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ai_agent_versions_insert ON public.ai_agent_versions;
CREATE POLICY ai_agent_versions_insert ON public.ai_agent_versions FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'admin'));

GRANT SELECT, INSERT ON public.ai_agent_versions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_agent_versions TO service_role;
SELECT public.enforce_workspace_scope('public.ai_agent_versions'::regclass);

-- Keep the newest 30 per agent.
CREATE OR REPLACE FUNCTION public.ai_agent_versions_prune()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM ai_agent_versions
  WHERE agent_id = NEW.agent_id
    AND id NOT IN (
      SELECT id FROM ai_agent_versions WHERE agent_id = NEW.agent_id ORDER BY created_at DESC, id DESC LIMIT 30
    );
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ai_agent_versions_prune ON public.ai_agent_versions;
CREATE TRIGGER ai_agent_versions_prune AFTER INSERT ON public.ai_agent_versions
  FOR EACH ROW EXECUTE FUNCTION public.ai_agent_versions_prune();
