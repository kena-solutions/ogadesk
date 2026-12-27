-- ============================================================
-- 218_campaign_list_stats.sql — what the Broadcasts table shows for email and SMS campaigns
--
-- campaign_list_stats(account, ids) → one row per campaign: the template's name, how many people it was delivered
-- to, and how many opened it (each person once, scanners and prefetches apart, as in campaign_stats). One query for
-- the whole list instead of one results call per campaign. Additive and idempotent.
-- ============================================================
CREATE OR REPLACE FUNCTION public.campaign_list_stats(p_account uuid, p_ids uuid[])
RETURNS TABLE (campaign_id uuid, template_name text, delivered bigint, opened bigint)
LANGUAGE sql STABLE
AS $$
  SELECT c.id,
         COALESCE(et.name, st.name),
         (SELECT count(*) FROM public.campaign_recipients r WHERE r.campaign_id = c.id AND r.account_id = p_account AND r.status = 'delivered'),
         (SELECT count(DISTINCT e.recipient_id) FROM public.campaign_events e
           WHERE e.campaign_id = c.id AND e.account_id = p_account AND e.type = 'open' AND NOT e.automatic)
    FROM public.campaigns c
    LEFT JOIN public.email_templates et ON et.id = c.template_id
    LEFT JOIN public.sms_templates st ON st.id = c.sms_template_id
   WHERE c.account_id = p_account AND c.id = ANY (p_ids)
$$;
REVOKE ALL ON FUNCTION public.campaign_list_stats(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_list_stats(uuid, uuid[]) TO service_role;
