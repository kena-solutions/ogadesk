-- ============================================================
-- 155_ai_knowledge_suggestions.sql: learn from what teammates answer.
--
-- When the AI hands a chat to a teammate and the teammate answers the customer, a daily job drafts a short
-- question-and-answer from that exchange. The draft waits in ai_knowledge_suggestions for an admin to accept (it
-- becomes a Q&A knowledge source), edit or dismiss it. Nothing is published without a tap.
--
--   * ai_knowledge_suggestions: one row per handed-off chat (pending / accepted / dismissed; 'skipped' = looked at,
--     nothing reusable to learn, kept so the chat is not examined again).
--   * ai_suggestion_candidates(limit): handed-off chats of the last 7 days (at least 30 minutes old) where a
--     teammate wrote after the handoff and no suggestion exists yet. service_role only (the cron).
-- Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.ai_knowledge_suggestions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id  uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  agent_id         uuid REFERENCES public.ai_agents(id) ON DELETE SET NULL,
  question         text NOT NULL DEFAULT '' CHECK (length(question) <= 500),
  suggested_answer text NOT NULL DEFAULT '' CHECK (length(suggested_answer) <= 4000),
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed', 'skipped')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  decided_at       timestamptz,
  decided_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
-- One look per chat.
CREATE UNIQUE INDEX IF NOT EXISTS ai_knowledge_suggestions_chat_idx
  ON public.ai_knowledge_suggestions (account_id, conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_knowledge_suggestions_account_idx
  ON public.ai_knowledge_suggestions (account_id, status, created_at DESC);

ALTER TABLE public.ai_knowledge_suggestions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_knowledge_suggestions_select ON public.ai_knowledge_suggestions;
CREATE POLICY ai_knowledge_suggestions_select ON public.ai_knowledge_suggestions FOR SELECT USING (public.is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ai_knowledge_suggestions_update ON public.ai_knowledge_suggestions;
CREATE POLICY ai_knowledge_suggestions_update ON public.ai_knowledge_suggestions FOR UPDATE
  USING (public.is_account_member(account_id, 'admin')) WITH CHECK (public.is_account_member(account_id, 'admin'));
GRANT SELECT, UPDATE ON public.ai_knowledge_suggestions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_knowledge_suggestions TO service_role;
SELECT public.enforce_workspace_scope('public.ai_knowledge_suggestions'::regclass);

CREATE OR REPLACE FUNCTION public.ai_suggestion_candidates(p_limit integer DEFAULT 10)
RETURNS TABLE (account_id uuid, conversation_id uuid, agent_id uuid, question text, handoff_at timestamptz)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT x.account_id, x.conversation_id, x.agent_id, x.question, x.handoff_at
    FROM (
      SELECT DISTINCT ON (l.conversation_id)
             l.account_id, l.conversation_id, l.agent_id, btrim(l.question) AS question, l.created_at AS handoff_at
        FROM ai_reply_log l
       WHERE l.outcome = 'handoff' AND l.conversation_id IS NOT NULL
         AND l.created_at > now() - interval '7 days' AND l.created_at < now() - interval '30 minutes'
         AND coalesce(btrim(l.question), '') <> ''
         AND NOT EXISTS (SELECT 1 FROM ai_knowledge_suggestions s WHERE s.account_id = l.account_id AND s.conversation_id = l.conversation_id)
         AND EXISTS (
               SELECT 1 FROM messages m
                WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'agent' AND m.ai_generated = false
                  AND m.content_type <> 'event' AND m.content_text IS NOT NULL AND m.created_at > l.created_at)
       ORDER BY l.conversation_id, l.created_at DESC
    ) x
   ORDER BY x.handoff_at
   LIMIT greatest(1, least(coalesce(p_limit, 10), 50))
$$;
REVOKE ALL ON FUNCTION public.ai_suggestion_candidates(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_suggestion_candidates(integer) TO service_role;
