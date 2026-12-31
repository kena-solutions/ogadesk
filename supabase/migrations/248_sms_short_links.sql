-- ============================================================
-- 248_sms_short_links.sql — short links in campaign texts, and clicks in the Broadcasts table
--
--   * sms_short_codes: what a short code in a text stands for. A stop link (ogadesk.com/u/<code>) names a contact,
--     a tracked link (ogadesk.com/l/<code>) names a campaign recipient. Written and read by the server only.
--   * campaign_list_stats: also says how many people clicked and whether the campaign has links. Someone who opened
--     or clicked counts as delivered. The return columns change, so the function is dropped and made again (in this
--     one transaction); the running code reads the columns it knows and ignores the new ones.
-- Safe under the previous code; the old long links keep working.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.sms_short_codes (
  code       text PRIMARY KEY CHECK (code ~ '^[0-9A-Za-z]{10}$'),
  kind       text NOT NULL CHECK (kind IN ('stop', 'link')),
  ref_id     uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sms_short_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_short_codes FROM anon, authenticated;
GRANT SELECT, INSERT ON public.sms_short_codes TO service_role;

DROP FUNCTION IF EXISTS public.campaign_list_stats(uuid, uuid[]);
CREATE FUNCTION public.campaign_list_stats(p_account uuid, p_ids uuid[])
RETURNS TABLE (campaign_id uuid, template_name text, delivered bigint, opened bigint, clicked bigint, has_links boolean)
LANGUAGE sql STABLE
AS $$
  SELECT c.id,
         COALESCE(et.name, st.name),
         (SELECT count(*) FROM public.campaign_recipients r
           WHERE r.campaign_id = c.id AND r.account_id = p_account
             AND (r.status = 'delivered' OR (r.status = 'sent' AND r.id IN (
                   SELECT e.recipient_id FROM public.campaign_events e
                    WHERE e.campaign_id = c.id AND e.type IN ('open', 'click') AND NOT e.automatic AND e.recipient_id IS NOT NULL)))),
         (SELECT count(DISTINCT e.recipient_id) FROM public.campaign_events e
           WHERE e.campaign_id = c.id AND e.account_id = p_account AND e.type = 'open' AND NOT e.automatic),
         (SELECT count(DISTINCT e.recipient_id) FROM public.campaign_events e
           WHERE e.campaign_id = c.id AND e.account_id = p_account AND e.type = 'click' AND NOT e.automatic),
         jsonb_array_length(COALESCE(c.links, '[]'::jsonb)) > 0
    FROM public.campaigns c
    LEFT JOIN public.email_templates et ON et.id = c.template_id
    LEFT JOIN public.sms_templates st ON st.id = c.sms_template_id
   WHERE c.account_id = p_account AND c.id = ANY (p_ids)
$$;
REVOKE ALL ON FUNCTION public.campaign_list_stats(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_list_stats(uuid, uuid[]) TO service_role;
