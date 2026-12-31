-- ============================================================
-- 252_form_addresses.sql — which form sits at which path on a connected domain
--
-- One address per form, one form per path. Replaces account_domains.home_form_id, which stays (unused) so the code
-- serving during the deploy keeps working.
--
-- Also: a root domain is proven by moving its nameservers, with no TXT record first, so only one workspace at a time
-- may be setting one up.
--
-- Written only by the server (service role); members can read. Additive and idempotent.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.form_addresses (
  form_id     uuid PRIMARY KEY REFERENCES public.forms(id) ON DELETE CASCADE,
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  domain_id   uuid NOT NULL REFERENCES public.account_domains(id) ON DELETE CASCADE,
  path        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT form_addresses_path CHECK (path ~ '^(/|(/[A-Za-z0-9_-]+)+)$' AND length(path) <= 200)
);
CREATE UNIQUE INDEX IF NOT EXISTS form_addresses_domain_path ON public.form_addresses (domain_id, path);
CREATE INDEX IF NOT EXISTS form_addresses_account ON public.form_addresses (account_id);

ALTER TABLE public.form_addresses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.form_addresses FROM anon, authenticated;
GRANT SELECT ON public.form_addresses TO authenticated;
DROP POLICY IF EXISTS form_addresses_select ON public.form_addresses;
CREATE POLICY form_addresses_select ON public.form_addresses
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
SELECT public.enforce_workspace_scope('public.form_addresses'::regclass);

-- What each domain's front page showed is now the form at "/".
INSERT INTO public.form_addresses (form_id, account_id, domain_id, path)
SELECT DISTINCT ON (d.home_form_id) d.home_form_id, d.account_id, d.id, '/'
  FROM public.account_domains d
  JOIN public.forms f ON f.id = d.home_form_id AND f.account_id = d.account_id
 ORDER BY d.home_form_id, d.created_at
ON CONFLICT DO NOTHING;

-- Lead forms whose links used a domain keep the same address.
INSERT INTO public.form_addresses (form_id, account_id, domain_id, path)
SELECT f.id, f.account_id, d.id, '/f/' || f.public_id
  FROM public.forms f
  JOIN public.account_domains d ON d.id::text = f.settings->>'domainId' AND d.account_id = f.account_id
 WHERE f.kind = 'lead'
ON CONFLICT DO NOTHING;

-- Should two workspaces already be setting up the same one, the first keeps it, so the index can be built.
UPDATE public.account_domains d SET status = 'failed'
 WHERE d.kind = 'root' AND d.status IN ('verifying', 'review', 'pending')
   AND EXISTS (SELECT 1 FROM public.account_domains o
                WHERE o.hostname = d.hostname AND o.kind = 'root' AND o.status IN ('verifying', 'review', 'pending')
                  AND (o.created_at, o.id) < (d.created_at, d.id));

CREATE UNIQUE INDEX IF NOT EXISTS account_domains_root_claim ON public.account_domains (hostname)
  WHERE kind = 'root' AND status IN ('verifying', 'review', 'pending');
