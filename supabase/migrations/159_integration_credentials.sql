-- ============================================================
-- 159_integration_credentials.sql
--
-- A workspace's own app credentials for an integration whose platform key can be overridden (Google Calendar, Meta Ads,
-- TikTok Ads). The platform admin decides per integration whether the platform's key, the workspace's key, or both
-- (the workspace's wins) are used (admin console → Platform settings → Integrations). Values are sealed with the app's
-- ENCRYPTION_KEY; only the service-role API reads them. Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.integration_credentials (
  account_id     uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  integration_id text NOT NULL CHECK (integration_id ~ '^[a-z][a-z0-9_]{1,40}$'),
  secrets        text,
  secret_hints   jsonb NOT NULL DEFAULT '{}'::jsonb,
  values         jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, integration_id)
);

ALTER TABLE public.integration_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_credentials FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_credentials TO service_role;

DROP TRIGGER IF EXISTS integration_credentials_touch ON public.integration_credentials;
CREATE TRIGGER integration_credentials_touch BEFORE UPDATE ON public.integration_credentials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

SELECT public.enforce_workspace_scope('public.integration_credentials'::regclass);
