-- ============================================================
-- 222_sms_stats.sql — simple SMS numbers for Settings → SMS
--
-- sms_stats(account, days) → one json object for the last `days` days (1 to 90): texts sent, delivered, failed and
-- skipped, the credits spent (bought and free), and the SMS campaigns run. A person counts in the window of the
-- time their text went out, or of their campaign when nothing was sent (skipped). Additive and idempotent.
-- ============================================================
CREATE OR REPLACE FUNCTION public.sms_stats(p_account uuid, p_days integer)
RETURNS jsonb
LANGUAGE sql STABLE
AS $$
  WITH since AS (SELECT now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 90)) AS at),
  rows AS (
    SELECT r.status, r.credits_free, r.credits_paid
      FROM public.campaign_recipients r
      JOIN public.campaigns c ON c.id = r.campaign_id AND c.channel = 'sms', since
     WHERE r.account_id = p_account AND coalesce(r.sent_at, c.created_at) >= since.at
  )
  SELECT jsonb_build_object(
    'sent',         (SELECT count(*) FROM rows WHERE status IN ('sent', 'delivered')),
    'delivered',    (SELECT count(*) FROM rows WHERE status = 'delivered'),
    'failed',       (SELECT count(*) FROM rows WHERE status = 'failed'),
    'skipped',      (SELECT count(*) FROM rows WHERE status = 'skipped'),
    'credits_paid', (SELECT coalesce(sum(credits_paid), 0) FROM rows),
    'credits_free', (SELECT coalesce(sum(credits_free), 0) FROM rows),
    'campaigns',    (SELECT count(*) FROM public.campaigns c, since WHERE c.account_id = p_account AND c.channel = 'sms' AND c.created_at >= since.at AND c.status <> 'draft')
  )
$$;
REVOKE ALL ON FUNCTION public.sms_stats(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sms_stats(uuid, integer) TO service_role;
