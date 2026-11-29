-- ============================================================
-- 154_ai_knowledge_signals.sql: see where the knowledge falls short, and keep it healthy.
--
--   * ai_reply_log.retrieval_mode / embeddings_on: how the excerpts were found (semantic, keyword, both, none) and
--     whether embeddings were available, so a weak score is only compared within the same kind of search.
--   * ai_gap_state: a gap a teammate answered or dismissed disappears until customers ask it again.
--   * ai_knowledge_gaps(account, days): questions the knowledge could not answer well:
--       no_match   handed off, nothing matched
--       unverified the reply was blocked because it stated a fact nobody gave the AI
--       weak       the best semantic match was only just above the similarity floor
--   * ai_knowledge_health(account): documents, keyword-only documents (no embeddings), stale and failed sources.
--   * ai_keyword_only_documents(limit): documents the cron can try to embed now that an embedder may be available.
-- Idempotent.
-- ============================================================

ALTER TABLE public.ai_reply_log ADD COLUMN IF NOT EXISTS retrieval_mode text;
ALTER TABLE public.ai_reply_log ADD COLUMN IF NOT EXISTS embeddings_on boolean;
ALTER TABLE public.ai_reply_log DROP CONSTRAINT IF EXISTS ai_reply_log_retrieval_mode_check;
ALTER TABLE public.ai_reply_log ADD CONSTRAINT ai_reply_log_retrieval_mode_check
  CHECK (retrieval_mode IS NULL OR retrieval_mode IN ('semantic', 'keyword', 'both', 'none'));

-- ---------- gaps a teammate dealt with ----------
CREATE TABLE IF NOT EXISTS public.ai_gap_state (
  account_id   uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  question_key text NOT NULL CHECK (length(question_key) BETWEEN 1 AND 300),
  state        text NOT NULL CHECK (state IN ('answered', 'dismissed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, question_key)
);
ALTER TABLE public.ai_gap_state ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_gap_state_select ON public.ai_gap_state;
CREATE POLICY ai_gap_state_select ON public.ai_gap_state FOR SELECT USING (public.is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ai_gap_state_insert ON public.ai_gap_state;
CREATE POLICY ai_gap_state_insert ON public.ai_gap_state FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ai_gap_state_update ON public.ai_gap_state;
CREATE POLICY ai_gap_state_update ON public.ai_gap_state FOR UPDATE
  USING (public.is_account_member(account_id, 'admin')) WITH CHECK (public.is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ai_gap_state_delete ON public.ai_gap_state;
CREATE POLICY ai_gap_state_delete ON public.ai_gap_state FOR DELETE USING (public.is_account_member(account_id, 'admin'));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_gap_state TO authenticated, service_role;
SELECT public.enforce_workspace_scope('public.ai_gap_state'::regclass);

-- ---------- gaps ----------
CREATE OR REPLACE FUNCTION public.ai_knowledge_gaps(p_account uuid, p_days integer DEFAULT 30, p_weak_below numeric DEFAULT 0.4)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH since AS (SELECT now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90))) AS t),
  hits AS (
    SELECT lower(btrim(l.question)) AS q, l.conversation_id, l.agent_id, l.created_at,
           CASE
             WHEN l.outcome = 'handoff' AND l.sources_count = 0 THEN 'no_match'
             WHEN l.outcome = 'handoff' AND l.handoff_reason = 'ungrounded' THEN 'unverified'
             WHEN l.retrieval_mode IN ('semantic', 'both') AND l.top_score IS NOT NULL AND l.top_score < p_weak_below
                  AND l.sources_count > 0 THEN 'weak'
           END AS kind
      FROM ai_reply_log l, since
     WHERE l.account_id = p_account AND l.created_at >= since.t
       AND l.outcome IN ('handoff', 'replied') AND coalesce(btrim(l.question), '') <> ''
  ),
  grouped AS (
    SELECT h.q AS question,
           count(DISTINCT h.conversation_id) AS n,
           (array_agg(h.agent_id ORDER BY h.created_at DESC))[1] AS agent_id,
           max(h.created_at) AS last_at,
           CASE WHEN bool_or(h.kind = 'no_match') THEN 'no_match'
                WHEN bool_or(h.kind = 'unverified') THEN 'unverified'
                ELSE 'weak' END AS kind
      FROM hits h
     WHERE h.kind IS NOT NULL
     GROUP BY h.q
  ),
  open_gaps AS (
    SELECT g.* FROM grouped g
     WHERE NOT EXISTS (SELECT 1 FROM ai_gap_state s WHERE s.account_id = p_account AND s.question_key = g.question AND s.created_at >= g.last_at)
     ORDER BY g.n DESC, g.last_at DESC
     LIMIT 20
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('question', question, 'count', n, 'agent_id', agent_id, 'kind', kind) ORDER BY n DESC, last_at DESC), '[]'::jsonb)
    FROM open_gaps
$$;
REVOKE ALL ON FUNCTION public.ai_knowledge_gaps(uuid, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_knowledge_gaps(uuid, integer, numeric) TO authenticated, service_role;

-- ---------- health ----------
CREATE OR REPLACE FUNCTION public.ai_knowledge_health(p_account uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'documents', (SELECT count(*) FROM ai_knowledge_documents d WHERE d.account_id = p_account AND d.status = 'ready'),
    'keyword_only_documents', (
      SELECT count(DISTINCT c.document_id) FROM ai_knowledge_chunks c WHERE c.account_id = p_account AND c.embedding IS NULL),
    'failed_sources', (SELECT count(*) FROM ai_knowledge_sources s WHERE s.account_id = p_account AND s.status = 'failed'),
    'stale_sources', (
      SELECT count(*) FROM ai_knowledge_sources s
       WHERE s.account_id = p_account AND s.sync_interval <> 'none' AND s.next_sync_at IS NOT NULL
         AND s.next_sync_at < now() - interval '1 day' AND s.status <> 'failed')
  )
$$;
REVOKE ALL ON FUNCTION public.ai_knowledge_health(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_knowledge_health(uuid) TO authenticated, service_role;

-- ---------- backfill candidates (cron) ----------
-- Ready documents with chunks that have no embedding, not tried in the last 6 hours (claimed_at is set while a
-- document is being indexed), so an account without a working embedder is not retried every 5 minutes.
CREATE OR REPLACE FUNCTION public.ai_keyword_only_documents(p_limit integer DEFAULT 20)
RETURNS TABLE (account_id uuid, document_id uuid)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT d.account_id, d.id
    FROM ai_knowledge_documents d
   WHERE d.status = 'ready'
     AND (d.claimed_at IS NULL OR d.claimed_at < now() - interval '6 hours')
     AND d.updated_at < now() - interval '6 hours'
     AND EXISTS (SELECT 1 FROM ai_knowledge_chunks c WHERE c.document_id = d.id AND c.embedding IS NULL)
   ORDER BY d.updated_at
   LIMIT greatest(1, least(coalesce(p_limit, 20), 100))
$$;
REVOKE ALL ON FUNCTION public.ai_keyword_only_documents(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_keyword_only_documents(integer) TO service_role;
