-- ============================================================
-- 246_account_domains.sql — the addresses a workspace's forms are served from
--
-- Three kinds: a free name under ogadesk.com, the customer's own subdomain (CNAME to us) and their own root domain
-- (they move its nameservers to our Cloudflare). An own domain serves only after the workspace proves it controls it
-- with a TXT record holding verify_token.
--
-- Only proven rows are unique by hostname, so nobody can block a domain they do not own. A deleted workspace keeps its
-- rows (account_id NULL) until the cron has taken them out of Cloudflare. A removed root domain is kept as 'removed',
-- because its DNS still lives with us and only the same workspace may bring it back.
--
-- Written only by the server (service role); members can read. Also seeds the plan limit custom_domains_max
-- (own domains; the free name does not count). A missing limit means unlimited, so every plan gets a value.
-- Additive and idempotent.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.account_domains (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  hostname         text NOT NULL,
  kind             text NOT NULL,
  status           text NOT NULL,
  verify_token     text NOT NULL DEFAULT '',
  verified_at      timestamptz,
  cf_hostname_id   text,
  cf_zone_id       text,
  -- Root domains: nameservers and the DNS records copied for the customer to check. Also the last error.
  details          jsonb NOT NULL DEFAULT '{}',
  home_form_id     uuid REFERENCES public.forms(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  checked_at       timestamptz,
  expires_at       timestamptz
);
ALTER TABLE public.account_domains DROP CONSTRAINT IF EXISTS account_domains_shape;
ALTER TABLE public.account_domains ADD CONSTRAINT account_domains_shape CHECK (
  kind IN ('free', 'subdomain', 'root')
  AND status IN ('verifying', 'review', 'pending', 'active', 'failed', 'removed')
  AND hostname = lower(hostname) AND length(hostname) BETWEEN 4 AND 253
  AND jsonb_typeof(details) = 'object'
);
CREATE UNIQUE INDEX IF NOT EXISTS account_domains_hostname_proven ON public.account_domains (hostname) WHERE verified_at IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS account_domains_account_hostname ON public.account_domains (account_id, hostname);
CREATE UNIQUE INDEX IF NOT EXISTS account_domains_one_free ON public.account_domains (account_id) WHERE kind = 'free';
CREATE INDEX IF NOT EXISTS account_domains_hostname ON public.account_domains (hostname);

ALTER TABLE public.account_domains ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_domains FROM anon, authenticated;
GRANT SELECT ON public.account_domains TO authenticated;
DROP POLICY IF EXISTS account_domains_select ON public.account_domains;
CREATE POLICY account_domains_select ON public.account_domains
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
-- Only the active workspace's rows (migration 125).
SELECT public.enforce_workspace_scope('public.account_domains'::regclass);

UPDATE public.plans
   SET limits = limits || jsonb_build_object('custom_domains_max', CASE id WHEN 'free' THEN 0 WHEN 'starter' THEN 1 WHEN 'pro' THEN 3 ELSE 10 END)
 WHERE NOT (limits ? 'custom_domains_max');
