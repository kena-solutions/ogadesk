-- ============================================================
-- 244_transactional_send_status.sql — transactional sends on the SMS and Email dashboard cards
--
-- A delivery report now leaves its mark on the send (status), and channel_transactional_stats(account, channel,
-- days, time zone) returns the counts for the same calendar days as channel_send_stats (migration 233) with the
-- latest five sends. Additive and idempotent; the code running before this ignores both.
-- Sends made before this stay 'sent': their reports were not kept.
-- ============================================================
ALTER TABLE public.transactional_sends ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'sent';
ALTER TABLE public.transactional_sends DROP CONSTRAINT IF EXISTS transactional_sends_status_check;
ALTER TABLE public.transactional_sends ADD CONSTRAINT transactional_sends_status_check CHECK (status IN ('sent', 'delivered', 'failed'));
CREATE INDEX IF NOT EXISTS transactional_sends_account_idx ON public.transactional_sends (account_id, channel, created_at DESC);

CREATE OR REPLACE FUNCTION public.channel_transactional_stats(p_account uuid, p_channel text, p_days integer, p_tz text)
RETURNS jsonb
LANGUAGE sql STABLE
AS $$
  WITH span AS (
    SELECT least(greatest(coalesce(p_days, 30), 1), 90) AS days, (now() AT TIME ZONE p_tz)::date AS today
  ),
  since AS (SELECT ((today - (days - 1))::timestamp AT TIME ZONE p_tz) AS at FROM span),
  sends AS (
    SELECT s.id, s.recipient, s.template_id, s.status, s.created_at
      FROM public.transactional_sends s, since
     WHERE s.account_id = p_account AND s.channel = p_channel AND s.created_at >= since.at
  ),
  recent AS (SELECT * FROM sends ORDER BY created_at DESC LIMIT 5)
  SELECT jsonb_build_object(
    'sent',      (SELECT count(*) FROM sends),
    'delivered', (SELECT count(*) FROM sends WHERE status = 'delivered'),
    'failed',    (SELECT count(*) FROM sends WHERE status = 'failed'),
    'recent', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', r.id, 'to', r.recipient, 'status', r.status, 'at', r.created_at,
               'template', coalesce(e.name, t.name)
             ) ORDER BY r.created_at DESC), '[]'::jsonb)
        FROM recent r
        LEFT JOIN public.email_templates e ON p_channel = 'email' AND e.id = r.template_id AND e.account_id = p_account
        LEFT JOIN public.sms_templates t ON p_channel = 'sms' AND t.id = r.template_id AND t.account_id = p_account
    )
  )
$$;
REVOKE ALL ON FUNCTION public.channel_transactional_stats(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.channel_transactional_stats(uuid, text, integer, text) TO service_role;
