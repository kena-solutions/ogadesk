-- A sender ID chosen on an SMS template. Empty = the platform's default sender. A removed sender ID clears it.
-- Additive: the previous code never reads it.
ALTER TABLE public.sms_templates ADD COLUMN IF NOT EXISTS sender_id uuid REFERENCES public.sms_sender_ids(id) ON DELETE SET NULL;
