-- ============================================================
-- 214_email_economics.sql — what campaign email costs and earns, and how delivery looks, for the admin console
--
--   * admin.platform_settings.email_cost_usd_per_1000: what the email provider charges us per 1,000 (default 0 =
--     not set yet; the console then shows revenue only).
--   * admin.email_economics(p_days): campaign emails sent, how many used the plan's allowance (cost, no revenue) and
--     how many used bought credits (revenue at today's price), per day and per business. Counts and money only.
--   * admin.campaign_health(p_days): per channel, delivery counts and the top failure reasons. No text, no addresses.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
ALTER TABLE admin.platform_settings ADD COLUMN IF NOT EXISTS email_cost_usd_per_1000 numeric(10, 4) NOT NULL DEFAULT 0
  CHECK (email_cost_usd_per_1000 >= 0 AND email_cost_usd_per_1000 <= 1000);

CREATE OR REPLACE FUNCTION admin.email_economics(p_days integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  WITH since AS (SELECT now() - make_interval(days => least(greatest(p_days, 1), 90)) AS at),
  prices AS (SELECT email_credit_usd_per_1000::float8 AS sell, email_cost_usd_per_1000::float8 AS cost FROM admin.platform_settings WHERE id = 1),
  sent AS (
    SELECT r.account_id, r.sent_at, r.status, r.claim
      FROM public.campaign_recipients r JOIN public.campaigns c ON c.id = r.campaign_id AND c.channel = 'email', since
     WHERE r.sent_at >= since.at AND r.status IN ('sent', 'delivered', 'failed') AND r.claim IN ('ok', 'credit')
  ),
  totals AS (
    SELECT count(*) AS emails, count(*) FILTER (WHERE claim = 'credit') AS paid, count(*) FILTER (WHERE claim = 'ok') AS included,
           count(*) FILTER (WHERE status = 'delivered') AS delivered, count(*) FILTER (WHERE status = 'failed') AS failed
      FROM sent
  ),
  days AS (
    SELECT (sent_at AT TIME ZONE 'utc')::date AS day, count(*) AS emails, count(*) FILTER (WHERE claim = 'credit') AS paid FROM sent GROUP BY 1
  ),
  top AS (
    SELECT a.id, a.name, count(*) AS emails, count(*) FILTER (WHERE s.claim = 'credit') AS paid
      FROM sent s JOIN public.accounts a ON a.id = s.account_id GROUP BY a.id, a.name ORDER BY count(*) DESC LIMIT 20
  )
  SELECT jsonb_build_object(
    'sellPer1000', (SELECT sell FROM prices), 'costPer1000', (SELECT cost FROM prices),
    'totals', (SELECT to_jsonb(totals) FROM totals),
    'days', coalesce((SELECT jsonb_agg(to_jsonb(days) ORDER BY day) FROM days), '[]'::jsonb),
    'top', coalesce((SELECT jsonb_agg(to_jsonb(top) ORDER BY emails DESC) FROM top), '[]'::jsonb)
  )
$$;

CREATE OR REPLACE FUNCTION admin.campaign_health(p_days integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  WITH since AS (SELECT now() - make_interval(days => least(greatest(p_days, 1), 90)) AS at),
  rows AS (
    SELECT c.channel, r.status, left(regexp_replace(coalesce(r.error, 'Unknown'), '\s+', ' ', 'g'), 100) AS reason
      FROM public.campaign_recipients r JOIN public.campaigns c ON c.id = r.campaign_id, since
     WHERE r.sent_at >= since.at AND r.status IN ('sent', 'delivered', 'failed')
  ),
  per AS (
    SELECT channel, count(*) AS total, count(*) FILTER (WHERE status = 'delivered') AS delivered, count(*) FILTER (WHERE status = 'failed') AS failed
      FROM rows GROUP BY channel
  ),
  why AS (
    SELECT channel, reason, n FROM (
      SELECT channel, reason, count(*) AS n, row_number() OVER (PARTITION BY channel ORDER BY count(*) DESC) AS rk
        FROM rows WHERE status = 'failed' GROUP BY channel, reason) x WHERE rk <= 8
  )
  SELECT jsonb_build_object(
    'channels', coalesce((SELECT jsonb_agg(to_jsonb(per)) FROM per), '[]'::jsonb),
    'reasons', coalesce((SELECT jsonb_agg(to_jsonb(why) ORDER BY channel, n DESC) FROM why), '[]'::jsonb)
  )
$$;
REVOKE ALL ON FUNCTION admin.email_economics(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION admin.campaign_health(integer) FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ogadesk_admin_api') THEN
    GRANT EXECUTE ON FUNCTION admin.email_economics(integer) TO ogadesk_admin_api;
    GRANT EXECUTE ON FUNCTION admin.campaign_health(integer) TO ogadesk_admin_api;
  END IF;
END $$;
