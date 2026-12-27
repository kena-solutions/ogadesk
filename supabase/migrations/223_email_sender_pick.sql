-- ============================================================
-- 223_email_sender_pick.sql — an email template or campaign can name the sender it goes out from
--
--   email_templates.email_sender_id / campaigns.email_sender_id → email_senders (migration 183).
-- Deleting a sender clears the choice, so the default From address takes over. Additive and
-- nullable: code that does not know the columns keeps working, mailbox_id is untouched. Idempotent.
-- ============================================================
ALTER TABLE public.email_templates ADD COLUMN IF NOT EXISTS email_sender_id uuid REFERENCES public.email_senders(id) ON DELETE SET NULL;
ALTER TABLE public.campaigns       ADD COLUMN IF NOT EXISTS email_sender_id uuid REFERENCES public.email_senders(id) ON DELETE SET NULL;
