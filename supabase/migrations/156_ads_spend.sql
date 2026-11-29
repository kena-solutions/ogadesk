-- ============================================================
-- 156_ads_spend.sql
--
-- Ads data (Meta Ads, TikTok Ads, Google Ads): a workspace connects an ad account and we pull daily spend per ad so
-- Reports can show cost per conversation beside the ad-referred chats (contacts.utm_campaign holds the Click-to-
-- WhatsApp ad id).
--   integrations.kind      opened up: any provider key (the app validates it), no longer a fixed list
--   integration_sync_log   one row per sync / event, behind the "Connection status" and "Recent delivery log" cards
--   ad_spend_daily         one row per ad per day, upserted by the hourly sync
-- Idempotent.
-- ============================================================

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.integrations'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%' AND pg_get_constraintdef(oid) LIKE '%google_calendar%'
  LOOP
    EXECUTE format('ALTER TABLE public.integrations DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.integrations DROP CONSTRAINT IF EXISTS integrations_kind_format;
ALTER TABLE public.integrations ADD CONSTRAINT integrations_kind_format CHECK (kind ~ '^[a-z][a-z0-9_]{1,40}$');

CREATE TABLE IF NOT EXISTS public.integration_sync_log (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  integration_id uuid NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  type           text NOT NULL CHECK (type IN ('sync', 'event')),
  status         text NOT NULL CHECK (status IN ('ok', 'error')),
  message        text,
  rows_count     integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integration_sync_log_idx ON public.integration_sync_log (integration_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ad_spend_daily (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  integration_id  uuid NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  network         text NOT NULL CHECK (network IN ('meta', 'tiktok', 'google')),
  day             date NOT NULL,
  campaign_id     text,
  campaign_name   text,
  adset_id        text,
  ad_id           text NOT NULL,
  ad_name         text,
  spend           numeric(14, 4) NOT NULL DEFAULT 0,
  currency        text,
  impressions     bigint NOT NULL DEFAULT 0,
  clicks          bigint NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (integration_id, day, ad_id)
);
CREATE INDEX IF NOT EXISTS ad_spend_daily_account_idx ON public.ad_spend_daily (account_id, day DESC);
CREATE INDEX IF NOT EXISTS ad_spend_daily_ad_idx ON public.ad_spend_daily (account_id, ad_id);

ALTER TABLE public.integration_sync_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_spend_daily ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS integration_sync_log_select ON public.integration_sync_log;
CREATE POLICY integration_sync_log_select ON public.integration_sync_log FOR SELECT USING (public.is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ad_spend_daily_select ON public.ad_spend_daily;
CREATE POLICY ad_spend_daily_select ON public.ad_spend_daily FOR SELECT USING (public.is_account_member(account_id));

REVOKE ALL ON public.integration_sync_log, public.ad_spend_daily FROM anon;
GRANT SELECT ON public.integration_sync_log, public.ad_spend_daily TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_sync_log, public.ad_spend_daily TO service_role;

DROP TRIGGER IF EXISTS ad_spend_daily_touch ON public.ad_spend_daily;
CREATE TRIGGER ad_spend_daily_touch BEFORE UPDATE ON public.ad_spend_daily FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

SELECT public.enforce_workspace_scope('public.integration_sync_log'::regclass);
SELECT public.enforce_workspace_scope('public.ad_spend_daily'::regclass);
