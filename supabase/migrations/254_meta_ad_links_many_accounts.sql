-- ============================================================
-- 254_meta_ad_links_many_accounts.sql — a Facebook Page may report on several ad accounts
--
--   Drops the one-row-per-Page constraint; meta_ad_links_pair_key (253) still forbids the same pair twice.
--   Run after the code that matches rows on the pair is serving.
-- ============================================================
ALTER TABLE public.meta_ad_links DROP CONSTRAINT IF EXISTS meta_ad_links_integration_id_page_id_key;
