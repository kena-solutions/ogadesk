-- ============================================================
-- 251_knowledge_dedupe.sql
--
-- Deduplicating the knowledge library:
--   * replace_ai_knowledge_chunks: a document's chunks are swapped in one transaction, one run at a time, so
--     two indexing runs can no longer both keep theirs;
--   * find_ai_knowledge_similar / match_ai_knowledge_qa_closest: Q&A pairs that mean the same thing;
--   * removes chunks already doubled.
-- Only additions plus that cleanup, so the code still serving during the deploy is unaffected. Safe to re-run.
-- ============================================================

CREATE OR REPLACE FUNCTION public.replace_ai_knowledge_chunks(p_account_id uuid, p_document_id uuid, p_rows jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_document_id::text, 0));
  DELETE FROM ai_knowledge_chunks WHERE document_id = p_document_id AND account_id = p_account_id;
  INSERT INTO ai_knowledge_chunks (document_id, account_id, chunk_index, content, embedding, embedding_model)
  SELECT d.id,
         d.account_id,
         (r.value ->> 'chunk_index')::int,
         r.value ->> 'content',
         (r.value ->> 'embedding')::vector(1536),
         r.value ->> 'embedding_model'
    FROM ai_knowledge_documents d
   CROSS JOIN jsonb_array_elements(p_rows) AS r
   WHERE d.id = p_document_id AND d.account_id = p_account_id;
END;
$$;

-- Pairs of Q&A chunks at or above p_min_similarity, among the newest p_max_chunks. Same model only.
CREATE OR REPLACE FUNCTION public.find_ai_knowledge_similar(
  p_account_id     uuid,
  p_min_similarity real,
  p_max_chunks     integer
)
RETURNS TABLE (a_document uuid, a_index integer, b_document uuid, b_index integer) AS $$
  WITH qa AS MATERIALIZED (
    SELECT c.id, c.document_id, c.chunk_index, c.embedding, c.embedding_model
      FROM ai_knowledge_chunks c
      JOIN ai_knowledge_sources s ON s.id = c.source_id AND s.type = 'qa'
     WHERE c.account_id = p_account_id
       AND c.embedding IS NOT NULL
     ORDER BY c.created_at DESC
     LIMIT GREATEST(p_max_chunks, 0)
  )
  SELECT a.document_id, a.chunk_index, b.document_id, b.chunk_index
    FROM qa a
    JOIN qa b
      ON a.id < b.id
     AND a.embedding_model IS NOT DISTINCT FROM b.embedding_model
     AND 1 - (a.embedding <=> b.embedding) >= p_min_similarity
   LIMIT 2000;
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

-- For each new embedding (item = its position, from 0): the closest Q&A chunk, if close enough.
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_qa_closest(
  p_account_id     uuid,
  p_embeddings     text[],
  p_model          text,
  p_min_similarity real
)
RETURNS TABLE (item integer, document_id uuid, chunk_index integer) AS $$
  SELECT (q.n - 1)::int, best.document_id, best.chunk_index
    FROM unnest(p_embeddings) WITH ORDINALITY AS q(embedding, n)
   CROSS JOIN LATERAL (
     SELECT c.document_id, c.chunk_index, 1 - (c.embedding <=> q.embedding::vector(1536)) AS score
       FROM ai_knowledge_chunks c
       JOIN ai_knowledge_sources s ON s.id = c.source_id AND s.type = 'qa'
      WHERE c.account_id = p_account_id
        AND c.embedding IS NOT NULL
        AND (c.embedding_model IS NULL OR c.embedding_model = p_model)
      -- Ordering by the score (not the distance operator) scans this account's rows exactly; the vector index
      -- would search every account's and could miss them.
      ORDER BY score DESC
      LIMIT 1
   ) best
   WHERE best.score >= p_min_similarity;
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

REVOKE ALL ON FUNCTION public.replace_ai_knowledge_chunks(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_ai_knowledge_chunks(uuid, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.find_ai_knowledge_similar(uuid, real, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_ai_knowledge_similar(uuid, real, integer) TO service_role;
REVOKE ALL ON FUNCTION public.match_ai_knowledge_qa_closest(uuid, text[], text, real) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_qa_closest(uuid, text[], text, real) TO service_role;

-- Documents indexed twice hold two batches (one created_at per insert): keep the newest batch.
WITH doubled AS (
  SELECT document_id
    FROM public.ai_knowledge_chunks
   GROUP BY document_id, chunk_index
  HAVING count(*) > 1
), newest AS (
  SELECT c.document_id, max(c.created_at) AS created_at
    FROM public.ai_knowledge_chunks c
   WHERE c.document_id IN (SELECT document_id FROM doubled)
   GROUP BY c.document_id
)
DELETE FROM public.ai_knowledge_chunks c
 USING newest n
 WHERE c.document_id = n.document_id
   AND c.created_at < n.created_at;
