-- The admin console lists SMS delivery reports (migration 225), but its least-privilege role was never given the table,
-- so GET /admin/sms/reports answered 500. Read only. Additive and idempotent.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ogadesk_admin_api') THEN
    GRANT SELECT ON public.sms_delivery_reports TO ogadesk_admin_api;
    DROP POLICY IF EXISTS admin_api_read ON public.sms_delivery_reports;
    CREATE POLICY admin_api_read ON public.sms_delivery_reports FOR SELECT TO ogadesk_admin_api USING (true);
  END IF;
END $$;
