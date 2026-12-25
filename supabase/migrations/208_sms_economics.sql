-- ============================================================
-- 208_sms_economics.sql — what SMS costs us and earns, for the admin console's Sending page
--
--   * admin.sms_economics(p_days): texts sent, credits spent (free and bought), revenue at today's credit price,
--     the provider's cost converted to US dollars, delivery counts, per day and per business. Counts and money
--     only; never message text or numbers.
-- Revenue is recognised when bought credits are spent, at the price in force now, so it is approximate if the
-- price changed. Free credits are cost with no revenue. Additive and idempotent.
-- ============================================================
CREATE OR REPLACE FUNCTION admin.sms_economics(p_days integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  WITH since AS (SELECT now() - make_interval(days => least(greatest(p_days, 1), 90)) AS at),
  price AS (SELECT sms_credit_usd_per_1000::float8 AS per_1000 FROM admin.platform_settings WHERE id = 1),
  cfg AS (SELECT coalesce((SELECT base_currency FROM public.currency_settings WHERE id = 1), 'NGN') AS base),
  fx AS (SELECT cfg.base, CASE WHEN cfg.base = 'USD' THEN 1 ELSE (SELECT e.rate FROM public.exchange_rates e WHERE e.base = cfg.base AND e.quote = 'USD') END AS to_usd FROM cfg),
  sent AS (
    SELECT r.account_id, r.status, r.sent_at, coalesce(r.parts, 0) AS parts, r.credits_free, r.credits_paid, r.cost_amount,
           CASE WHEN r.cost_amount IS NULL OR r.cost_currency IS NULL THEN NULL
                WHEN upper(r.cost_currency) = 'USD' THEN r.cost_amount::float8
                WHEN upper(r.cost_currency) = fx.base THEN r.cost_amount::float8 * fx.to_usd
                ELSE r.cost_amount::float8 / NULLIF((SELECT e.rate FROM public.exchange_rates e WHERE e.base = fx.base AND e.quote = upper(r.cost_currency)), 0) * fx.to_usd
           END AS cost_usd
      FROM public.campaign_recipients r
      JOIN public.campaigns c ON c.id = r.campaign_id AND c.channel = 'sms', since, fx
     WHERE r.sent_at >= since.at AND (r.credits_free + r.credits_paid) > 0
  ),
  totals AS (
    SELECT count(*) AS texts, coalesce(sum(parts), 0) AS parts,
           coalesce(sum(credits_free), 0) AS credits_free, coalesce(sum(credits_paid), 0) AS credits_paid,
           count(*) FILTER (WHERE status = 'delivered') AS delivered, count(*) FILTER (WHERE status = 'failed') AS failed,
           coalesce(sum(cost_usd), 0) AS cost_usd, count(*) FILTER (WHERE cost_usd IS NULL) AS unpriced
      FROM sent
  ),
  days AS (
    SELECT (sent_at AT TIME ZONE 'utc')::date AS day, count(*) AS texts, coalesce(sum(credits_paid), 0) AS credits_paid,
           coalesce(sum(credits_free), 0) AS credits_free, coalesce(sum(cost_usd), 0) AS cost_usd
      FROM sent GROUP BY 1
  ),
  top AS (
    SELECT a.id, a.name, count(*) AS texts, coalesce(sum(s.credits_paid), 0) AS credits_paid,
           coalesce(sum(s.credits_free), 0) AS credits_free, coalesce(sum(s.cost_usd), 0) AS cost_usd
      FROM sent s JOIN public.accounts a ON a.id = s.account_id GROUP BY a.id, a.name ORDER BY count(*) DESC LIMIT 20
  )
  SELECT jsonb_build_object(
    'pricePer1000', (SELECT per_1000 FROM price),
    'totals', (SELECT to_jsonb(totals) FROM totals),
    'days', coalesce((SELECT jsonb_agg(to_jsonb(days) ORDER BY day) FROM days), '[]'::jsonb),
    'top', coalesce((SELECT jsonb_agg(to_jsonb(top) ORDER BY texts DESC) FROM top), '[]'::jsonb)
  )
$$;
REVOKE ALL ON FUNCTION admin.sms_economics(integer) FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ogadesk_admin_api') THEN
    GRANT EXECUTE ON FUNCTION admin.sms_economics(integer) TO ogadesk_admin_api;
  END IF;
END $$;
