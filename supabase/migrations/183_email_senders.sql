-- ============================================================
-- 183_email_senders.sql — several sending domains per workspace, and the addresses sent from them
--
--   * email_sending_domains: a workspace may now have more than one (the app caps it).
--   * email_senders: "Name <local@domain>" addresses on a workspace's domain.
-- Written only by the server (service role). Members can read. Idempotent.
-- ============================================================
ALTER TABLE public.email_sending_domains DROP CONSTRAINT IF EXISTS email_sending_domains_account_id_key;
CREATE INDEX IF NOT EXISTS email_sending_domains_account_idx ON public.email_sending_domains (account_id);

CREATE TABLE IF NOT EXISTS public.email_senders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  domain_id   uuid NOT NULL REFERENCES public.email_sending_domains(id) ON DELETE CASCADE,
  local_part  text NOT NULL CHECK (local_part = lower(local_part)),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, local_part)
);
CREATE INDEX IF NOT EXISTS email_senders_account_idx ON public.email_senders (account_id);
ALTER TABLE public.email_senders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_senders FROM anon, authenticated;
GRANT SELECT ON public.email_senders TO authenticated;
DROP POLICY IF EXISTS email_senders_select ON public.email_senders;
CREATE POLICY email_senders_select ON public.email_senders
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
-- Only the active workspace's rows (migration 125).
SELECT public.enforce_workspace_scope('public.email_senders'::regclass);
