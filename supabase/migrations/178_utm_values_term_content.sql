-- ============================================================
-- 178_utm_values_term_content.sql: the reusable UTM library also keeps utm_term and utm_content values.
-- Idempotent.
-- ============================================================
ALTER TABLE public.utm_values DROP CONSTRAINT IF EXISTS utm_values_kind_check;
ALTER TABLE public.utm_values
  ADD CONSTRAINT utm_values_kind_check CHECK (kind IN ('source', 'medium', 'campaign', 'term', 'content'));
