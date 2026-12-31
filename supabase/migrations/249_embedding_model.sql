-- ============================================================
-- 249_embedding_model.sql
--
-- The platform's embedding providers are now tried first for every business, with the business's own key as the
-- backup. Vectors from different models cannot be compared, so each chunk records the model that embedded it and
-- search only compares vectors of the same model. Additive: the code still serving during the deploy keeps using
-- match_ai_knowledge_semantic_v2 and inserts chunks without the column.
-- Also lets the FAQ import log its model calls as 'faq_extract'. Safe to re-run.
-- ============================================================

ALTER TABLE public.ai_knowledge_chunks ADD COLUMN IF NOT EXISTS embedding_model text;

-- Existing vectors: businesses with their own embeddings key used OpenAI's model, the rest used the platform's first
-- embeddings instance. An 'openai/' prefix is dropped because it names the same model.
UPDATE public.ai_knowledge_chunks c
   SET embedding_model = 'text-embedding-3-small'
  FROM public.ai_configs a
 WHERE a.account_id = c.account_id AND a.embeddings_api_key IS NOT NULL
   AND c.embedding IS NOT NULL AND c.embedding_model IS NULL;

UPDATE public.ai_knowledge_chunks c
   SET embedding_model = p.model
  FROM (SELECT regexp_replace(model, '^openai/', '') AS model
          FROM admin.ai_instances
         WHERE uses ? 'embed'
         ORDER BY enabled DESC, priority, created_at
         LIMIT 1) p
 WHERE c.embedding IS NOT NULL AND c.embedding_model IS NULL;

CREATE OR REPLACE FUNCTION public.match_ai_knowledge_semantic_v3(
  p_account_id      uuid,
  p_query_embedding text,
  p_match_count     integer,
  p_model           text,
  p_source_ids      uuid[] DEFAULT NULL
)
RETURNS TABLE (id uuid, source_id uuid, document_id uuid, doc_title text, content text, score real) AS $$
  SELECT c.id,
         c.source_id,
         c.document_id,
         d.title,
         c.content,
         (1 - (c.embedding <=> p_query_embedding::vector(1536)))::real AS score
  FROM ai_knowledge_chunks c
  JOIN ai_knowledge_documents d ON d.id = c.document_id
  WHERE c.account_id = p_account_id
    AND c.embedding IS NOT NULL
    AND (c.embedding_model IS NULL OR c.embedding_model = p_model)
    AND (p_source_ids IS NULL OR c.source_id = ANY (p_source_ids))
  ORDER BY c.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic_v3(uuid, text, integer, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic_v3(uuid, text, integer, text, uuid[]) TO authenticated, service_role;

ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'playground', 'embed', 'assistant', 'auto_tag', 'template_check', 'email_template', 'routing', 'faq_extract'));
