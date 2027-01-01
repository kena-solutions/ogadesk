-- ============================================================
-- 255_ad_campaigns.sql — every campaign of the connected ad accounts, for the Ads tab
--
--   ad_campaigns  one row per campaign: status and all-time totals, refreshed by the hourly ads sync.
--                 ad_spend_daily only covers recent days; this keeps campaigns that finished long ago.
--   Members read; only the server writes.
-- Additive and idempotent: the previous code ignores it.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.ad_campaigns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  integration_id  uuid NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  network         text NOT NULL CHECK (network IN ('meta', 'tiktok')),
  ad_account_id   text NOT NULL,
  campaign_id     text NOT NULL,
  name            text NOT NULL,
  status          text NOT NULL CHECK (status IN ('live', 'paused', 'ended', 'issue')),
  switched_on     boolean NOT NULL DEFAULT false,  -- the on/off switch at the ad network (an ended campaign can be on)
  platform_status text,
  objective       text,
  starts_at       timestamptz,
  ends_at         timestamptz,
  ad_ids          text[] NOT NULL DEFAULT '{}',    -- ads that ever delivered, to match leads to the campaign
  spend           numeric(16, 4) NOT NULL DEFAULT 0,
  impressions     bigint NOT NULL DEFAULT 0,
  clicks          bigint NOT NULL DEFAULT 0,
  currency        text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (integration_id, campaign_id)
);
CREATE INDEX IF NOT EXISTS ad_campaigns_account_idx ON public.ad_campaigns (account_id, spend DESC);

ALTER TABLE public.ad_campaigns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ad_campaigns_select ON public.ad_campaigns;
CREATE POLICY ad_campaigns_select ON public.ad_campaigns FOR SELECT USING (public.is_account_member(account_id));

REVOKE ALL ON public.ad_campaigns FROM anon;
GRANT SELECT ON public.ad_campaigns TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ad_campaigns TO service_role;

SELECT public.enforce_workspace_scope('public.ad_campaigns'::regclass);
