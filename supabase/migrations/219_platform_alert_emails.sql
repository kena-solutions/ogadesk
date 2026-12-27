-- ============================================================
-- 219_platform_alert_emails.sql — where OgaDesk's own alerts go
--
-- admin.email_settings.alert_emails: addresses told when something needs the platform team (a template waiting for
-- review). Edited in the admin console (Platform settings → Email). public.platform_alert_emails() is how the app reads
-- it; while the list is empty it returns the active superadmins, so an alert is never silently dropped.
-- Additive and idempotent.
-- ============================================================
ALTER TABLE admin.email_settings ADD COLUMN IF NOT EXISTS alert_emails text[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION public.platform_alert_emails()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, admin
AS $$
  SELECT CASE
    WHEN cardinality(s.alert_emails) > 0 THEN s.alert_emails
    ELSE ARRAY(SELECT lower(u.email) FROM admin.admin_users u WHERE u.role = 'superadmin' AND u.status = 'active')
  END
  FROM admin.email_settings s WHERE s.id = 1
$$;
REVOKE ALL ON FUNCTION public.platform_alert_emails() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_alert_emails() TO service_role;
