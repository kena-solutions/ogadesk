-- ============================================================
-- 163_integration_by_names.sql
--
-- Appointments "Booked by" and Payments "Created by" used to be a two-value list (AI assistant / Teammate). They now hold
-- the actual name (the teammate who pressed the button, or the AI agent), so the columns become plain text. Existing
-- rows keep their old words, which are valid text. Only the pack-owned (locked) tables are touched. Idempotent.
-- ============================================================
UPDATE public.custom_fields f
SET field_type = 'text', field_options = NULL
FROM public.custom_tables t
WHERE f.table_id = t.id
  AND t.source IN ('appointments', 'payments')
  AND f.key IN ('booked_by', 'created_by')
  AND f.field_type = 'enum';
