-- ============================================================
-- 215_sms_public_offer.sql — Nigeria for SMS, and what the public landing page may say about SMS
--
--   * sms_country_rates: Nigeria (NG, +234) is added and allowed. Kenya is left as it is; switch it off in the
--     admin console (SMS → Countries) if SMS should be Nigeria only.
--   * sms_public_offer(): the countries SMS may be sent to, the cheapest credits per text and the credit price, for
--     the marketing page. Counts and prices only. Read with the service role.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
INSERT INTO public.sms_country_rates (country, dial_code, allowed) VALUES ('NG', '234', true) ON CONFLICT (country) DO NOTHING;

CREATE OR REPLACE FUNCTION public.sms_public_offer()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  SELECT jsonb_build_object(
    'countries', coalesce((SELECT jsonb_agg(country ORDER BY country) FROM public.sms_country_rates WHERE allowed), '[]'::jsonb),
    'minCreditsPerPart', (SELECT min(credits_per_part) FROM public.sms_country_rates WHERE allowed),
    'usdPer1000', (SELECT sms_credit_usd_per_1000::float8 FROM admin.platform_settings WHERE id = 1),
    'freeOnSignup', (SELECT sms_free_credits_signup FROM admin.platform_settings WHERE id = 1)
  )
$$;
REVOKE ALL ON FUNCTION public.sms_public_offer() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sms_public_offer() TO service_role;
