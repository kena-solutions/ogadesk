-- ============================================================
-- 233_dashboard_messaging.sql — the SMS and Email dashboard cards
--
-- channel_send_stats(account, channel, days, time zone) → one json object for the last `days` calendar days (1 to 90,
-- in the caller's zone, today included): what was sent by source and by day, how the campaign sends did, and the
-- latest campaign. Additive and idempotent; nothing that runs today calls it.
--
-- Sources: campaigns (broadcasts and automation steps), API sends (outbound_messages 'txn:%', so test emails are
-- not counted), and for email also inbox replies and SMTP sends. The time zone is checked by the caller.
-- ============================================================
CREATE OR REPLACE FUNCTION public.channel_send_stats(p_account uuid, p_channel text, p_days integer, p_tz text)
RETURNS jsonb
LANGUAGE sql STABLE
AS $$
  WITH span AS (
    SELECT least(greatest(coalesce(p_days, 30), 1), 90) AS days, (now() AT TIME ZONE p_tz)::date AS today
  ),
  since AS (SELECT ((today - (days - 1))::timestamp AT TIME ZONE p_tz) AS at FROM span),
  rec AS (
    SELECT r.id, r.status, coalesce(r.sent_at, c.created_at) AS at
      FROM public.campaigns c
      JOIN public.campaign_recipients r ON r.campaign_id = c.id, since
     WHERE c.account_id = p_account AND c.channel = p_channel AND coalesce(r.sent_at, c.created_at) >= since.at
  ),
  sends AS (
    SELECT 'campaigns' AS source, at FROM rec WHERE status IN ('sent', 'delivered')
    UNION ALL
    SELECT 'api', coalesce(o.sent_at, o.created_at)
      FROM public.outbound_messages o, since
     WHERE o.account_id = p_account AND o.channel = p_channel AND o.idempotency_key LIKE 'txn:%'
       AND o.status = 'sent' AND coalesce(o.sent_at, o.created_at) >= since.at
    UNION ALL
    SELECT 'replies', m.created_at
      FROM public.conversations v
      JOIN public.messages m ON m.conversation_id = v.id, since
     WHERE p_channel = 'email' AND v.account_id = p_account AND v.channel = 'email'
       AND m.sender_type <> 'customer' AND m.content_type <> 'event'
       AND m.status IN ('sent', 'delivered', 'read') AND m.created_at >= since.at
    UNION ALL
    SELECT 'smtp', e.created_at
      FROM public.email_smtp_events e, since
     WHERE p_channel = 'email' AND e.account_id = p_account AND e.created_at >= since.at
  ),
  per_day AS (SELECT (at AT TIME ZONE p_tz)::date AS day, count(*) AS n FROM sends GROUP BY 1),
  hits AS (
    SELECT e.type, count(DISTINCT e.recipient_id) AS n
      FROM public.campaign_events e
      JOIN rec ON rec.id = e.recipient_id
     WHERE e.type IN ('open', 'click') AND NOT e.automatic
     GROUP BY e.type
  ),
  latest AS (
    SELECT c.id, c.name, c.status, coalesce(c.finished_at, c.created_at) AS at
      FROM public.campaigns c
     WHERE c.account_id = p_account AND c.channel = p_channel AND c.automation_id IS NULL
       AND c.status IN ('sending', 'sent', 'failed')
     ORDER BY c.created_at DESC
     LIMIT 1
  )
  SELECT jsonb_build_object(
    'sources', jsonb_build_object(
      'campaigns', (SELECT count(*) FROM sends WHERE source = 'campaigns'),
      'api',       (SELECT count(*) FROM sends WHERE source = 'api'),
      'replies',   (SELECT count(*) FROM sends WHERE source = 'replies'),
      'smtp',      (SELECT count(*) FROM sends WHERE source = 'smtp')
    ),
    'daily', (
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'count', coalesce(p.n, 0)) ORDER BY d.day)
        FROM (SELECT (today - g)::date AS day FROM span, generate_series(0, span.days - 1) g) d
        LEFT JOIN per_day p ON p.day = d.day
    ),
    'results', jsonb_build_object(
      'delivered', (SELECT count(*) FROM rec WHERE status = 'delivered'),
      'failed',    (SELECT count(*) FROM rec WHERE status = 'failed'),
      'opened',    coalesce((SELECT n FROM hits WHERE type = 'open'), 0),
      'clicked',   coalesce((SELECT n FROM hits WHERE type = 'click'), 0)
    ),
    'latest', (
      SELECT jsonb_build_object(
        'id', l.id, 'name', l.name, 'status', l.status, 'at', l.at,
        'delivered', count(*) FILTER (WHERE r.status = 'delivered'),
        'sent',      count(*) FILTER (WHERE r.status IN ('sent', 'delivered')),
        'failed',    count(*) FILTER (WHERE r.status = 'failed')
      )
        FROM latest l
        LEFT JOIN public.campaign_recipients r ON r.campaign_id = l.id
       GROUP BY l.id, l.name, l.status, l.at
    )
  )
$$;
REVOKE ALL ON FUNCTION public.channel_send_stats(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.channel_send_stats(uuid, text, integer, text) TO service_role;
