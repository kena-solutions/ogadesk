-- ============================================================
-- 187_email_delivery_events.sql — delivery, bounce and complaint reports
--
--   * email_event_endpoint: the one PostShiba webhook endpoint for the platform and its signing
--     secret (issued once, at creation).
--   * messages.email_provider_id: PostShiba's id, to match a report to the reply it is about.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_event_endpoint (
  id           smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  endpoint_id  text,
  secret       text,                 -- encrypted by the app
  created_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.email_event_endpoint ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_event_endpoint FROM anon, authenticated;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS email_provider_id text;
CREATE INDEX IF NOT EXISTS messages_email_provider_id_idx ON public.messages (email_provider_id) WHERE email_provider_id IS NOT NULL;
