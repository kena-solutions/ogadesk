-- ============================================================
-- 196_forward_list_ai_email_smtp_unlock.sql
--
--   * email_mailbox_forwards: a mailbox can forward a copy to several addresses (each confirms
--     by its own emailed link). The single forward_to of migration 195 is copied over.
--   * ai_agents.channels may include 'email', and every existing agent gets it (email is on by default).
--   * confirm_codes: a 6-digit code emailed to people who sign in with Google (no password), so they
--     can confirm it is them before a secret is shown. Only a hash is kept.
--   * email_smtp_credentials.password_encrypted: so an admin can see the SMTP password again after confirming.
-- Additive and idempotent; safe while the previous code is still serving.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_mailbox_forwards (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  mailbox_id        uuid NOT NULL REFERENCES public.email_mailboxes(id) ON DELETE CASCADE,
  address           text NOT NULL,
  confirmed_at      timestamptz,
  token_hash        text,
  token_expires_at  timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mailbox_id, address)
);
CREATE UNIQUE INDEX IF NOT EXISTS email_mailbox_forwards_token_idx ON public.email_mailbox_forwards (token_hash) WHERE token_hash IS NOT NULL;
ALTER TABLE public.email_mailbox_forwards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_mailbox_forwards FROM anon, authenticated;
GRANT ALL ON public.email_mailbox_forwards TO service_role;

INSERT INTO public.email_mailbox_forwards (account_id, mailbox_id, address, confirmed_at, token_hash, token_expires_at)
SELECT account_id, id, forward_to, forward_confirmed_at, forward_token_hash, forward_token_expires_at
  FROM public.email_mailboxes
 WHERE forward_to IS NOT NULL
ON CONFLICT (mailbox_id, address) DO NOTHING;

-- AI agents can answer email.
ALTER TABLE public.ai_agents DROP CONSTRAINT IF EXISTS ai_agents_channels_check;
ALTER TABLE public.ai_agents ADD CONSTRAINT ai_agents_channels_check CHECK (channels <@ ARRAY['whatsapp', 'web_chat', 'email']::text[]);
ALTER TABLE public.ai_agents ALTER COLUMN channels SET DEFAULT ARRAY['whatsapp', 'web_chat', 'email']::text[];
UPDATE public.ai_agents SET channels = array_append(channels, 'email') WHERE NOT ('email' = ANY (channels));

CREATE TABLE IF NOT EXISTS public.confirm_codes (
  user_id     uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  code_hash   text NOT NULL,
  attempts    integer NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.confirm_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.confirm_codes FROM anon, authenticated;
GRANT ALL ON public.confirm_codes TO service_role;

ALTER TABLE public.email_smtp_credentials ADD COLUMN IF NOT EXISTS password_encrypted text;
