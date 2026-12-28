-- ============================================================
-- 228_campaign_repeats.sql — repeating email and SMS broadcasts
--
-- broadcast_schedules now holds a repeat for any channel. A WhatsApp run becomes a row in broadcasts, as
-- before; an email or SMS run becomes a row in campaigns, made from the template as it is at that time.
-- template_name keeps the template's name, for the list. Additive and idempotent; safe under the previous
-- code, which never creates an email or SMS row.
-- ============================================================
ALTER TABLE public.broadcast_schedules
  ADD COLUMN IF NOT EXISTS channel           text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp', 'email', 'sms')),
  ADD COLUMN IF NOT EXISTS email_template_id uuid REFERENCES public.email_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sms_template_id   uuid REFERENCES public.sms_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS email_sender_id   uuid REFERENCES public.email_senders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sms_sender_id     uuid REFERENCES public.sms_sender_ids(id) ON DELETE SET NULL;
