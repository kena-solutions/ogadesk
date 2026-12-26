-- ============================================================
-- 217_sms_country_pricing.sql — SMS credit price and cost per country, in that country's currency
--
--   * sms_country_rates.currency / price_per_1000 / cost_per_part: what a business in that country pays for
--     1,000 credits, and what the provider charges for one message part, both in `currency` (e.g. NGN).
--   * sms_credit_quote: when the customer pays in a currency that a country row prices directly, the amount is
--     that row's price (no conversion). Otherwise the global US-dollar price is converted, as before (207).
-- Additive and idempotent; safe under the previous code (the old columns and the global price still work).
-- ============================================================
ALTER TABLE public.sms_country_rates ADD COLUMN IF NOT EXISTS currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$');
ALTER TABLE public.sms_country_rates ADD COLUMN IF NOT EXISTS price_per_1000 numeric(14,2) CHECK (price_per_1000 IS NULL OR price_per_1000 > 0);
ALTER TABLE public.sms_country_rates ADD COLUMN IF NOT EXISTS cost_per_part numeric(14,5) CHECK (cost_per_part IS NULL OR cost_per_part >= 0);

CREATE OR REPLACE FUNCTION public.sms_credit_quote(p_credits integer, p_currency text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  WITH direct AS (
    SELECT round(p_credits / 1000.0 * r.price_per_1000, 2) AS price
      FROM sms_country_rates r
     WHERE r.currency = upper(p_currency) AND r.price_per_1000 IS NOT NULL
     ORDER BY r.allowed DESC, r.country LIMIT 1
  ),
  p AS (SELECT round(p_credits / 1000.0 * sms_credit_usd_per_1000, 2) AS price FROM admin.platform_settings WHERE id = 1),
  s AS (SELECT coalesce((SELECT base_currency FROM currency_settings WHERE id = 1), 'NGN') AS base),
  rate AS (
    SELECT CASE WHEN s.base = 'USD' THEN 1 ELSE (SELECT e.rate FROM exchange_rates e WHERE e.base = s.base AND e.quote = 'USD') END AS from_rate,
           CASE WHEN upper(p_currency) = s.base THEN 1 ELSE (SELECT e.rate FROM exchange_rates e WHERE e.base = s.base AND e.quote = upper(p_currency)) END AS to_rate
      FROM s
  )
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM direct) THEN
      (SELECT jsonb_build_object('amount', d.price, 'currency', upper(p_currency), 'baseAmount', d.price, 'baseCurrency', upper(p_currency)) FROM direct d)
    WHEN upper(p_currency) = 'USD' THEN jsonb_build_object('amount', p.price, 'currency', 'USD', 'baseAmount', p.price, 'baseCurrency', 'USD')
    WHEN rate.from_rate IS NULL OR rate.to_rate IS NULL THEN NULL
    ELSE jsonb_build_object('amount', round(public.payment_friendly_round(p.price / rate.from_rate * rate.to_rate), 2),
                            'currency', upper(p_currency), 'baseAmount', p.price, 'baseCurrency', 'USD')
  END
  FROM p, rate
$$;
REVOKE ALL ON FUNCTION public.sms_credit_quote(integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sms_credit_quote(integer, text) TO service_role;
