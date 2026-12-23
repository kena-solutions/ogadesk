-- ============================================================
-- 198_mailbox_sender_name.sql — the name customers see on a mailbox's replies
-- Nullable and additive; empty keeps the old behaviour (Senders tab name, then the workspace name).
-- ============================================================
ALTER TABLE public.email_mailboxes ADD COLUMN IF NOT EXISTS sender_name text;
