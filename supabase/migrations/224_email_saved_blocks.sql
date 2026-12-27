-- ============================================================
-- 224_email_saved_blocks.sql — blocks and sections a workspace saves from the email editor to reuse
--
-- One row = a name and the block(s) saved under it (the editor's block json). Written only by the
-- server (service role); members can read. Additive and idempotent.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_saved_blocks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  blocks      jsonb NOT NULL CHECK (jsonb_typeof(blocks) = 'array'),
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_saved_blocks_account_idx ON public.email_saved_blocks (account_id, created_at DESC);
ALTER TABLE public.email_saved_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_saved_blocks FROM anon, authenticated;
GRANT SELECT ON public.email_saved_blocks TO authenticated;
DROP POLICY IF EXISTS email_saved_blocks_select ON public.email_saved_blocks;
CREATE POLICY email_saved_blocks_select ON public.email_saved_blocks
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
-- Only the active workspace's rows (migration 125).
SELECT public.enforce_workspace_scope('public.email_saved_blocks'::regclass);
