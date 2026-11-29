-- ============================================================
-- 158_conversion_events.sql
--
-- Conversions back to the ad networks (Meta Conversions API for Click-to-WhatsApp, TikTok Events API): when a deal in a
-- SALES pipeline is created (Lead) or won (Purchase) we queue one event per connected conversions integration and a
-- flusher sends it with retries.
--   contacts.ctwa_clid / click_ids   the click ids the networks match on (first touch)
--   conversion_events                the outbox + delivery log (modelled on crm_outbox)
--   deals trigger                    the one hook every deal writer goes through (browser, API, automations, partner sync)
-- Idempotent.
-- ============================================================

ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS ctwa_clid text;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS click_ids jsonb;

CREATE TABLE IF NOT EXISTS public.conversion_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  integration_id  uuid NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  network         text NOT NULL CHECK (network IN ('meta', 'tiktok')),
  event           text NOT NULL CHECK (event IN ('lead', 'purchase')),
  deal_id         uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  contact_id      uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  value           numeric(14, 2),
  currency        text,
  event_time      timestamptz NOT NULL DEFAULT now(),
  -- deal:<deal>:<event>:<integration>. Unique, so reopening and re-winning a deal never counts twice.
  dedupe_key      text NOT NULL UNIQUE,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'skipped', 'dead')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_at       timestamptz,
  last_error      text,
  sent_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversion_events_due_idx ON public.conversion_events (next_attempt_at) WHERE status IN ('pending', 'processing');
CREATE INDEX IF NOT EXISTS conversion_events_integration_idx ON public.conversion_events (integration_id, created_at DESC);

ALTER TABLE public.conversion_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS conversion_events_select ON public.conversion_events;
CREATE POLICY conversion_events_select ON public.conversion_events FOR SELECT USING (public.is_account_member(account_id, 'admin'));
REVOKE ALL ON public.conversion_events FROM anon;
GRANT SELECT ON public.conversion_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversion_events TO service_role;

-- Take up to p_limit due events (same contract as crm_claim_outbox: SKIP LOCKED, stuck 'processing' retaken after 10 min,
-- the attempt is counted at claim time so a crash still counts).
CREATE OR REPLACE FUNCTION public.conversion_claim(p_limit integer)
RETURNS SETOF public.conversion_events
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE conversion_events o
     SET status = 'processing', locked_at = now(), attempts = o.attempts + 1
   WHERE o.id IN (
     SELECT c.id FROM conversion_events c
      WHERE (c.status = 'pending' AND c.next_attempt_at <= now())
         OR (c.status = 'processing' AND c.locked_at < now() - interval '10 minutes')
      ORDER BY c.next_attempt_at
      LIMIT p_limit
      FOR UPDATE SKIP LOCKED
   )
  RETURNING o.*;
$$;
REVOKE ALL ON FUNCTION public.conversion_claim(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.conversion_claim(integer) TO service_role;

-- Queue the events for one deal change. Never lets a failure here break the deal write itself.
CREATE OR REPLACE FUNCTION public.enqueue_conversion_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kind text;
  v_events text[] := ARRAY[]::text[];
  v_event text;
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF; -- a deal moved by another trigger (tickets) is not a sales outcome
  SELECT kind INTO v_kind FROM pipelines WHERE id = NEW.pipeline_id;
  IF v_kind IS DISTINCT FROM 'sales' THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    v_events := array_append(v_events, 'lead');
    IF NEW.status = 'won' THEN v_events := array_append(v_events, 'purchase'); END IF;
  ELSIF NEW.status = 'won' AND OLD.status IS DISTINCT FROM 'won' THEN
    v_events := array_append(v_events, 'purchase');
  END IF;

  FOREACH v_event IN ARRAY v_events LOOP
    INSERT INTO conversion_events (account_id, integration_id, network, event, deal_id, contact_id, value, currency, event_time, dedupe_key)
    SELECT i.account_id, i.id, CASE i.kind WHEN 'meta_conversions' THEN 'meta' ELSE 'tiktok' END, v_event, NEW.id, NEW.contact_id,
           CASE WHEN v_event = 'purchase' THEN NEW.value END, CASE WHEN v_event = 'purchase' THEN NEW.currency END, now(),
           'deal:' || NEW.id || ':' || v_event || ':' || i.id
      FROM integrations i
     WHERE i.account_id = NEW.account_id
       AND i.kind IN ('meta_conversions', 'tiktok_conversions')
       AND i.status IN ('connected', 'error')
       AND coalesce((i.config -> 'events' ->> CASE v_event WHEN 'lead' THEN 'lead' ELSE 'won' END)::boolean, true)
    ON CONFLICT (dedupe_key) DO NOTHING;
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'enqueue_conversion_events: %', SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deals_z_enqueue_conversions ON public.deals;
CREATE TRIGGER deals_z_enqueue_conversions
  AFTER INSERT OR UPDATE OF status ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_conversion_events();

SELECT public.enforce_workspace_scope('public.conversion_events'::regclass);
