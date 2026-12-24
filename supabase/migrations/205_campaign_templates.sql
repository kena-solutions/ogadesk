-- ============================================================
-- 205_campaign_templates.sql — campaigns sent from a designed email template
--
--   html          the template's cleaned html, copied when the campaign is created, so editing the template
--                 later never changes a campaign that is waiting or running. NULL = a plain-text campaign.
--   preview_text  the hidden line mail apps show after the subject
--   sender_name   the name on the email (NULL = the mailbox's, then the workspace's)
--   template_id   which template it was made from (kept for reference only)
--   send_mode     'single' = one email per person through the normal send path (each carries the workspace's
--                 PostShiba tenant); 'bulk' = PostShiba's bulk endpoint. Fixed when the campaign starts.
-- Additive and idempotent; safe under the previous code (which ignores the new columns).
-- ============================================================
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS html         text CHECK (html IS NULL OR length(html) <= 200000),
  ADD COLUMN IF NOT EXISTS preview_text text CHECK (preview_text IS NULL OR length(preview_text) <= 200),
  ADD COLUMN IF NOT EXISTS sender_name  text CHECK (sender_name IS NULL OR length(sender_name) <= 80),
  ADD COLUMN IF NOT EXISTS template_id  uuid REFERENCES public.email_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS send_mode    text NOT NULL DEFAULT 'single' CHECK (send_mode IN ('single', 'bulk'));

-- One round trip for a campaign's results page: recipients by status, skipped by reason, people who opened or
-- clicked (each counted once; scanners and prefetches apart, as *_auto) and clicks per link.
CREATE OR REPLACE FUNCTION public.campaign_stats(p_account uuid, p_campaign uuid)
RETURNS jsonb
LANGUAGE sql STABLE
AS $$
  SELECT jsonb_build_object(
    'recipients', COALESCE((SELECT jsonb_object_agg(status, n) FROM (
      SELECT status, count(*) AS n FROM public.campaign_recipients WHERE campaign_id = p_campaign AND account_id = p_account GROUP BY status) s), '{}'::jsonb),
    'skipped', COALESCE((SELECT jsonb_object_agg(reason, n) FROM (
      SELECT COALESCE(skip_reason, 'other') AS reason, count(*) AS n FROM public.campaign_recipients
      WHERE campaign_id = p_campaign AND account_id = p_account AND status = 'skipped' GROUP BY 1) s), '{}'::jsonb),
    'events', COALESCE((SELECT jsonb_object_agg(k, n) FROM (
      SELECT type || CASE WHEN automatic THEN '_auto' ELSE '' END AS k, count(DISTINCT recipient_id) AS n FROM public.campaign_events
      WHERE campaign_id = p_campaign AND account_id = p_account GROUP BY 1) e), '{}'::jsonb),
    'links', COALESCE((SELECT jsonb_agg(jsonb_build_object('url', url, 'clicks', n) ORDER BY n DESC) FROM (
      SELECT url, count(DISTINCT recipient_id) AS n FROM public.campaign_events
      WHERE campaign_id = p_campaign AND account_id = p_account AND type = 'click' AND NOT automatic AND url IS NOT NULL GROUP BY url ORDER BY n DESC LIMIT 50) l), '[]'::jsonb)
  );
$$;
REVOKE ALL ON FUNCTION public.campaign_stats(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_stats(uuid, uuid) TO service_role;
