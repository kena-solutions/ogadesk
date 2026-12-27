-- Every SMS delivery report Africa's Talking posts to us, kept for two weeks so the platform admin can see whether
-- reports arrive at all and whether they match a text. Holds no phone numbers or message text.
-- Additive: old code never touches it.
CREATE TABLE IF NOT EXISTS public.sms_delivery_reports (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_at    timestamptz NOT NULL DEFAULT now(),
  provider_id    text,
  status         text NOT NULL,            -- the provider's word (Success, Failed ...) or 'unreadable'
  failure_reason text,
  matched        boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS sms_delivery_reports_received_idx ON public.sms_delivery_reports (received_at DESC);
ALTER TABLE public.sms_delivery_reports ENABLE ROW LEVEL SECURITY; -- no policies: the server (service role) only
