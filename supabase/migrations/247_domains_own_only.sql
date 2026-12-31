-- ============================================================
-- 247_domains_own_only.sql — the free name.ogadesk.com addresses are gone
--
-- Only a business's own subdomain or root domain remains. Free addresses never had anything at Cloudflare, and a
-- form set to one falls back to ogadesk.com. Idempotent.
-- ============================================================
DELETE FROM public.account_domains WHERE kind = 'free';

DROP INDEX IF EXISTS public.account_domains_one_free;

ALTER TABLE public.account_domains DROP CONSTRAINT IF EXISTS account_domains_shape;
ALTER TABLE public.account_domains ADD CONSTRAINT account_domains_shape CHECK (
  kind IN ('subdomain', 'root')
  AND status IN ('verifying', 'review', 'pending', 'active', 'failed', 'removed')
  AND hostname = lower(hostname) AND length(hostname) BETWEEN 4 AND 253
  AND jsonb_typeof(details) = 'object'
);
