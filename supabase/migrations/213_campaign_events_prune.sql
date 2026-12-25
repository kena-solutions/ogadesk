-- ============================================================
-- 213_campaign_events_prune.sql — keep campaign_events for 18 months
--
-- prune_campaign_events(): deletes events older than 18 months, up to 20,000 per call (the sweep calls it often,
-- so a backlog clears over a few runs). Returns how many were removed. Additive; safe under the previous code.
-- ============================================================
CREATE OR REPLACE FUNCTION public.prune_campaign_events()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  WITH old AS (SELECT ctid FROM public.campaign_events WHERE created_at < now() - interval '18 months' LIMIT 20000)
  DELETE FROM public.campaign_events e USING old WHERE e.ctid = old.ctid;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.prune_campaign_events() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_campaign_events() TO service_role;
