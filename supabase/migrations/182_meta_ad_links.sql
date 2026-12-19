-- ============================================================
-- 182_meta_ad_links.sql — several Facebook Page → ad account pairs on one Meta Ads connection
--
--   * meta_ad_links: one row per connected Page, with the ad account it reports on and its sealed Page token.
--     Server access only (service role), so tokens never reach the browser.
--   * ad_spend_daily.ad_account_id: which ad account a spend row came from, so removing a pair can remove its spend.
-- Additive and idempotent: the previous code ignores both.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.meta_ad_links (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  integration_id  uuid NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  page_id         text NOT NULL,
  page_name       text NOT NULL,
  page_token      text,          -- sealed
  ad_account_id   text NOT NULL,
  ad_account_name text NOT NULL,
  currency        text,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (integration_id, page_id)
);
CREATE INDEX IF NOT EXISTS meta_ad_links_page_idx ON public.meta_ad_links (page_id);

ALTER TABLE public.meta_ad_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meta_ad_links FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meta_ad_links TO service_role;
SELECT public.enforce_workspace_scope('public.meta_ad_links'::regclass);

ALTER TABLE public.ad_spend_daily ADD COLUMN IF NOT EXISTS ad_account_id text;
