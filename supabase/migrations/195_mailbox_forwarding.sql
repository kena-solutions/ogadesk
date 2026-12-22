-- ============================================================
-- 195_mailbox_forwarding.sql — "also forward a copy to" on a mailbox
--
--   * forward_to: the address that gets a copy of every email the mailbox receives.
--   * forward_confirmed_at: forwarding stays off until the owner of that address opens the emailed link.
--   * forward_token_hash / forward_token_expires_at: the link's one-time token (only its hash is kept).
-- Nullable columns only; safe while the previous code is still serving.
-- ============================================================
ALTER TABLE public.email_mailboxes
  ADD COLUMN IF NOT EXISTS forward_to text,
  ADD COLUMN IF NOT EXISTS forward_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS forward_token_hash text,
  ADD COLUMN IF NOT EXISTS forward_token_expires_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS email_mailboxes_forward_token_idx
  ON public.email_mailboxes (forward_token_hash) WHERE forward_token_hash IS NOT NULL;
