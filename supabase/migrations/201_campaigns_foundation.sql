-- ============================================================
-- 199_campaigns_foundation.sql — bulk email (and later SMS) campaigns
--
--   * contacts.email_unsubscribed_at / sms_unsubscribed_at: per-channel opt-out, checked at send time.
--   * campaigns + campaign_recipients: one row per campaign and per contact in it. WhatsApp broadcasts
--     keep their own tables (they are tied to approved templates); this is for email and SMS.
--   * campaign_events: the single table every campaign report reads (delivered, failed, open, click ...).
-- Additive and idempotent; safe under the previous code.
-- ============================================================
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS email_unsubscribed_at timestamptz,
  ADD COLUMN IF NOT EXISTS sms_unsubscribed_at   timestamptz;

CREATE TABLE IF NOT EXISTS public.campaigns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  channel         text NOT NULL CHECK (channel IN ('email', 'sms')),
  name            text NOT NULL,
  subject         text,                         -- email only
  mailbox_id      uuid REFERENCES public.email_mailboxes(id) ON DELETE SET NULL,  -- the address it is sent from (email only)
  body            text NOT NULL,
  links           jsonb NOT NULL DEFAULT '[]'::jsonb,   -- the links in the body, in order; tracked clicks point at an index
  audience_filter jsonb,
  permission_confirmed boolean NOT NULL DEFAULT false,
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'failed', 'cancelled')),
  scheduled_at    timestamptz,
  started_at      timestamptz,
  finished_at     timestamptz,
  total_recipients integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaigns_account_idx ON public.campaigns (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS campaigns_due_idx ON public.campaigns (scheduled_at) WHERE status = 'scheduled';

CREATE TABLE IF NOT EXISTS public.campaign_recipients (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id  uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'delivered', 'failed', 'skipped')),
  chunk       integer,                           -- which bulk request carries it
  skip_reason text,                              -- no_address, unsubscribed, blocked, no_credits, country, ...
  error       text,
  provider_id text,                              -- the provider's message id, matched by delivery reports
  claim       text,                              -- 'ok' (plan allowance) or 'credit': what to give back if it never leaves
  sent_at     timestamptz,
  delivered_at timestamptz,
  UNIQUE (campaign_id, contact_id)
);
CREATE INDEX IF NOT EXISTS campaign_recipients_status_idx ON public.campaign_recipients (campaign_id, status);
CREATE INDEX IF NOT EXISTS campaign_recipients_provider_idx ON public.campaign_recipients (provider_id) WHERE provider_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.campaign_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  campaign_id  uuid REFERENCES public.campaigns(id) ON DELETE CASCADE,
  recipient_id uuid REFERENCES public.campaign_recipients(id) ON DELETE CASCADE,
  channel      text NOT NULL CHECK (channel IN ('email', 'sms')),
  type         text NOT NULL CHECK (type IN ('delivered', 'failed', 'open', 'click', 'bounce', 'complaint', 'unsubscribe')),
  url          text,
  reason       text,
  automatic    boolean NOT NULL DEFAULT false,   -- a scanner, proxy or pre-fetch, not a person
  event_id     text,                             -- the provider's event id (or ours for a hit): a repeat counts once
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaign_events_campaign_idx ON public.campaign_events (campaign_id, type);
CREATE UNIQUE INDEX IF NOT EXISTS campaign_events_event_id_idx ON public.campaign_events (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS campaign_events_created_idx ON public.campaign_events (created_at);

-- Service-role only: the API checks the caller's workspace before reading or writing.
ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.campaigns, public.campaign_recipients, public.campaign_events FROM anon, authenticated;
GRANT ALL ON public.campaigns, public.campaign_recipients, public.campaign_events TO service_role;

-- Where a queued send came from (reply, forward, campaign ...). Informational.
ALTER TABLE public.outbound_messages ADD COLUMN IF NOT EXISTS source text;

-- Takes up to p_n emails from the plan allowance, then from bought credits, in one step.
-- Answers how many each covered and how many nothing covered.
CREATE OR REPLACE FUNCTION public.claim_email_sends(p_account uuid, p_daily integer, p_monthly integer, p_n integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_day date := (now() AT TIME ZONE 'utc')::date;
  v_today integer;
  v_month integer;
  v_room integer;
  v_plan integer;
  v_credit integer := 0;
BEGIN
  IF p_n IS NULL OR p_n <= 0 THEN RETURN jsonb_build_object('plan', 0, 'credit', 0, 'short', 0); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('email_send:' || p_account::text));
  SELECT coalesce(sum(sent) FILTER (WHERE day = v_day), 0), coalesce(sum(sent), 0)
    INTO v_today, v_month
    FROM public.email_usage WHERE account_id = p_account AND day >= date_trunc('month', v_day)::date;
  v_room := least(coalesce(p_daily - v_today, p_n), coalesce(p_monthly - v_month, p_n));
  v_plan := least(p_n, greatest(v_room, 0));
  IF v_plan > 0 THEN
    INSERT INTO public.email_usage (account_id, day, sent) VALUES (p_account, v_day, v_plan)
    ON CONFLICT (account_id, day) DO UPDATE SET sent = public.email_usage.sent + v_plan;
  END IF;
  IF p_n > v_plan THEN
    SELECT least(balance, p_n - v_plan) INTO v_credit FROM public.email_credits WHERE account_id = p_account;
    v_credit := coalesce(v_credit, 0);
    IF v_credit > 0 THEN
      UPDATE public.email_credits SET balance = balance - v_credit, updated_at = now() WHERE account_id = p_account;
    END IF;
  END IF;
  RETURN jsonb_build_object('plan', v_plan, 'credit', v_credit, 'short', p_n - v_plan - v_credit);
END $$;
REVOKE ALL ON FUNCTION public.claim_email_sends(uuid, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_email_sends(uuid, integer, integer, integer) TO service_role;

-- Gives back what claim_email_sends took for emails that never left.
CREATE OR REPLACE FUNCTION public.release_email_sends(p_account uuid, p_plan integer, p_credit integer)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF coalesce(p_credit, 0) > 0 THEN
    INSERT INTO public.email_credits (account_id, balance) VALUES (p_account, p_credit)
    ON CONFLICT (account_id) DO UPDATE SET balance = public.email_credits.balance + p_credit, updated_at = now();
  END IF;
  IF coalesce(p_plan, 0) > 0 THEN
    UPDATE public.email_usage SET sent = greatest(sent - p_plan, 0)
     WHERE account_id = p_account AND day = (now() AT TIME ZONE 'utc')::date;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.release_email_sends(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_email_sends(uuid, integer, integer) TO service_role;

-- Applies a batch of campaign events (from the events queue) in one statement set. Each element:
--   { event_id, recipient_id?, provider_id?, tenant?, type, url?, reason?, automatic?, hard? }
-- type: delivered | bounce | dropped | spamreport | open | click. A repeat of an event_id changes nothing.
-- A failure is final; a spam report or a hard bounce opts the contact out of email; a dropped email that
-- never left gives its allowance or credit back. Returns how many new events were recorded.
CREATE OR REPLACE FUNCTION public.apply_campaign_events(p_events jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_new integer;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _ce (
    event_id text, recipient_id uuid, campaign_id uuid, account_id uuid, contact_id uuid, claim text,
    kind text, url text, reason text, automatic boolean, hard boolean, refundable boolean
  ) ON COMMIT DROP;
  TRUNCATE _ce;

  INSERT INTO _ce
  SELECT DISTINCT ON (e.event_id) e.event_id, r.id, r.campaign_id, r.account_id, r.contact_id, r.claim,
         CASE e.type WHEN 'delivered' THEN 'delivered' WHEN 'bounce' THEN 'bounce' WHEN 'dropped' THEN 'failed'
                     WHEN 'spamreport' THEN 'complaint' WHEN 'open' THEN 'open' WHEN 'click' THEN 'click' END,
         e.url, left(e.reason, 300), coalesce(e.automatic, false), coalesce(e.hard, false),
         e.type = 'dropped' AND coalesce(e.reason, '') ~* '(suppressed|firewall|render_failed|expired)'
    FROM jsonb_to_recordset(p_events) AS e(event_id text, recipient_id uuid, provider_id text, tenant text, type text, url text, reason text, automatic boolean, hard boolean)
    JOIN public.campaign_recipients r
      ON (e.recipient_id IS NOT NULL AND r.id = e.recipient_id) OR (e.recipient_id IS NULL AND e.provider_id IS NOT NULL AND r.provider_id = e.provider_id)
   WHERE e.type IN ('delivered', 'bounce', 'dropped', 'spamreport', 'open', 'click')
     AND e.event_id IS NOT NULL
     AND (e.tenant IS NULL OR EXISTS (SELECT 1 FROM public.email_tenants t WHERE t.account_id = r.account_id AND t.postshiba_tenant_id = e.tenant));

  -- Only events not seen before go on.
  CREATE TEMP TABLE IF NOT EXISTS _ce_new (LIKE _ce) ON COMMIT DROP;
  TRUNCATE _ce_new;
  WITH ins AS (
    INSERT INTO public.campaign_events (account_id, campaign_id, recipient_id, channel, type, url, reason, automatic, event_id)
    SELECT account_id, campaign_id, recipient_id, 'email', kind, url, reason, automatic, event_id FROM _ce
    ON CONFLICT (event_id) WHERE event_id IS NOT NULL DO NOTHING
    RETURNING event_id
  )
  INSERT INTO _ce_new SELECT c.* FROM _ce c JOIN ins USING (event_id);
  GET DIAGNOSTICS v_new = ROW_COUNT;

  -- Give back what a dropped email (never sent) had taken, once per recipient.
  PERFORM public.release_email_sends(a.account_id, a.plan, a.credit)
    FROM (SELECT n.account_id, count(*) FILTER (WHERE n.claim = 'ok')::int AS plan, count(*) FILTER (WHERE n.claim = 'credit')::int AS credit
            FROM _ce_new n JOIN public.campaign_recipients r ON r.id = n.recipient_id
           WHERE n.refundable AND r.claim IS NOT NULL AND r.status <> 'failed' GROUP BY n.account_id) a;
  UPDATE public.campaign_recipients r SET claim = NULL FROM _ce_new n WHERE n.recipient_id = r.id AND n.refundable;

  UPDATE public.campaign_recipients r SET status = 'delivered', delivered_at = now()
    FROM _ce_new n WHERE n.recipient_id = r.id AND n.kind = 'delivered' AND r.status IN ('pending', 'sent');
  UPDATE public.campaign_recipients r SET status = 'failed', error = coalesce(n.reason, n.kind)
    FROM _ce_new n WHERE n.recipient_id = r.id AND n.kind IN ('bounce', 'failed') AND r.status <> 'failed';

  UPDATE public.contacts c SET email_unsubscribed_at = coalesce(c.email_unsubscribed_at, now())
    FROM _ce_new n WHERE n.contact_id = c.id AND (n.kind = 'complaint' OR (n.kind = 'bounce' AND n.hard));

  RETURN v_new;
END $$;
REVOKE ALL ON FUNCTION public.apply_campaign_events(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_campaign_events(jsonb) TO service_role;
