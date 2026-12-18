-- ============================================================
-- 175_auto_tag_hybrid_default.sql: auto-tagging is Hybrid by default.
--   * New workspaces start on 'hybrid' (obvious tags added, the rest suggested).
--   * Workspaces still on the old untouched default ('suggest') move to 'hybrid' once.
-- Idempotent.
-- ============================================================
ALTER TABLE public.accounts ALTER COLUMN auto_tag_mode SET DEFAULT 'hybrid';
UPDATE public.accounts SET auto_tag_mode = 'hybrid' WHERE auto_tag_mode = 'suggest';
