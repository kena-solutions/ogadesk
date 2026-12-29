-- Emails and texts sent through the API from a transactional template. Each one keeps the provider's message id, so a
-- delivery report can be matched to it and sent to the workspace's webhooks. Additive: nothing else reads these tables.
CREATE TABLE IF NOT EXISTS public.transactional_sends (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL,
  channel     text NOT NULL CHECK (channel IN ('email', 'sms')),
  provider_id text NOT NULL,
  recipient   text NOT NULL,
  template_id uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS transactional_sends_provider_idx ON public.transactional_sends (channel, provider_id);
CREATE INDEX IF NOT EXISTS transactional_sends_created_idx ON public.transactional_sends (created_at);

-- A report is passed on once: the id of the report is the key.
CREATE TABLE IF NOT EXISTS public.transactional_events (
  event_id   text PRIMARY KEY,
  send_id    uuid NOT NULL REFERENCES public.transactional_sends(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.transactional_sends ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactional_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.transactional_sends, public.transactional_events FROM anon, authenticated;
GRANT ALL ON public.transactional_sends, public.transactional_events TO service_role;
