-- ============================================================
-- 181_email_domains.sql — a workspace's own email sending domain (PostShiba)
--
--   * email_tenants: the PostShiba tenant made for a workspace (one each, kept when a domain is removed).
--   * email_sending_domains: one domain per workspace, its DNS records and verification state.
-- Written only by the server (service role). Members can read their domain.
-- Additive and idempotent.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_tenants (
  account_id          uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  postshiba_tenant_id text NOT NULL UNIQUE,
  created_at          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.email_tenants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_tenants FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.email_sending_domains (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id              uuid NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE CASCADE,
  domain                  text NOT NULL CHECK (domain = lower(domain)),
  postshiba_domain_id     text UNIQUE,          -- null while it is being created
  dkim_status             text NOT NULL DEFAULT 'pending',
  return_path_status      text NOT NULL DEFAULT 'pending',
  dmarc_status            text NOT NULL DEFAULT 'pending',
  sending_allowed         boolean NOT NULL DEFAULT false,
  suspended               boolean NOT NULL DEFAULT false,
  suspended_reason        text,
  last_verification_error text,
  dns_records             jsonb NOT NULL DEFAULT '[]'::jsonb,
  verified_at             timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS email_sending_domains_domain_key ON public.email_sending_domains (domain);
ALTER TABLE public.email_sending_domains ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_sending_domains FROM anon, authenticated;
GRANT SELECT ON public.email_sending_domains TO authenticated;
DROP POLICY IF EXISTS email_sending_domains_select ON public.email_sending_domains;
CREATE POLICY email_sending_domains_select ON public.email_sending_domains
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
-- Only the active workspace's row (migration 125).
SELECT public.enforce_workspace_scope('public.email_sending_domains'::regclass);
