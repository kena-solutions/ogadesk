-- ============================================================
-- 253_meta_ad_link_pairs.sql — one meta_ad_links row per Page + ad account pair
--
--   First half of letting a Page report on several ad accounts: the code starts matching rows on all three
--   columns. The old UNIQUE (integration_id, page_id) is dropped by a later migration, once that code is serving.
-- Additive and idempotent: the previous code ignores it.
-- ============================================================
CREATE UNIQUE INDEX IF NOT EXISTS meta_ad_links_pair_key
  ON public.meta_ad_links (integration_id, page_id, ad_account_id);
