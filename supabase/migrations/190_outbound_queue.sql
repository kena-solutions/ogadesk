-- ============================================================
-- 190_outbound_queue.sql — the send queue and its ledger, and sending stats for the admin console
--
--   * outbound_messages: one row per email reply (and per WhatsApp message that had to wait or
--     carried an Idempotency-Key). Unique per (account, key), so the same request never sends twice.
--   * Delivery runs on the Cloudflare queue 'ogadesk-outbound'; this table is the record.
--     claim_outbound takes one row for sending, sweep_outbound finds rows the queue missed.
--   * admin.sending_stats / admin.outbound_action: what the admin console reads and does.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.outbound_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  channel         text NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE CASCADE,
  message_id      uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  idempotency_key text NOT NULL,
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          text NOT NULL CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'uncertain', 'cancelled')),
  attempts        integer NOT NULL DEFAULT 0,
  throttled       integer NOT NULL DEFAULT 0,       -- times the provider said "slow down"
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until    timestamptz,
  expires_at      timestamptz NOT NULL DEFAULT now() + interval '23 hours', -- stop retrying after this
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,
  UNIQUE (account_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS outbound_due_idx ON public.outbound_messages (next_attempt_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS outbound_open_conv_idx ON public.outbound_messages (conversation_id, created_at) WHERE status IN ('queued', 'sending');
CREATE INDEX IF NOT EXISTS outbound_created_idx ON public.outbound_messages (created_at);
ALTER TABLE public.outbound_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outbound_messages FROM anon, authenticated;
GRANT ALL ON public.outbound_messages TO service_role;

CREATE INDEX IF NOT EXISTS messages_outbound_created_idx ON public.messages (created_at) WHERE sender_type <> 'customer';

-- The queue worker takes one row by id. 'wait' = come back in that many seconds; 'done' = nothing to do
-- (already sent, being sent, cancelled or gone), which is what makes a repeated delivery harmless.
CREATE OR REPLACE FUNCTION public.claim_outbound(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  o public.outbound_messages%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.outbound_messages WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR o.status <> 'queued' THEN RETURN jsonb_build_object('state', 'done'); END IF;
  IF o.next_attempt_at > now() + interval '5 seconds' THEN
    RETURN jsonb_build_object('state', 'wait', 'seconds', ceil(extract(epoch FROM o.next_attempt_at - now())));
  END IF;
  -- Replies keep their order: an earlier one of the same chat goes first.
  IF EXISTS (SELECT 1 FROM public.outbound_messages e
              WHERE e.conversation_id = o.conversation_id AND e.status IN ('queued', 'sending')
                AND (e.created_at, e.id) < (o.created_at, o.id)) THEN
    RETURN jsonb_build_object('state', 'wait', 'seconds', 30);
  END IF;
  UPDATE public.outbound_messages
     SET status = 'sending', attempts = attempts + 1, locked_until = now() + interval '5 minutes'
   WHERE id = p_id RETURNING * INTO o;
  RETURN jsonb_build_object('state', 'claimed', 'row', to_jsonb(o));
END $$;
REVOKE ALL ON FUNCTION public.claim_outbound(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_outbound(uuid) TO service_role;

-- The safety net: returns due rows that need (back) on the queue. A worker that died mid-send leaves
-- 'sending' behind; only a send the provider de-duplicates is safe to repeat, the rest a person decides.
CREATE OR REPLACE FUNCTION public.sweep_outbound(p_limit integer)
RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE public.outbound_messages
     SET status = CASE WHEN payload->>'safeRetry' = 'true' THEN 'queued' ELSE 'uncertain' END,
         last_error = 'The send was interrupted', locked_until = NULL
   WHERE status = 'sending' AND locked_until < now();

  RETURN QUERY
  SELECT o.id FROM public.outbound_messages o
   WHERE o.status = 'queued' AND o.next_attempt_at <= now()
     AND NOT EXISTS (
       SELECT 1 FROM public.outbound_messages e
        WHERE e.conversation_id = o.conversation_id AND e.status IN ('queued', 'sending')
          AND (e.created_at, e.id) < (o.created_at, o.id))
   ORDER BY o.next_attempt_at LIMIT p_limit;
END $$;
REVOKE ALL ON FUNCTION public.sweep_outbound(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_outbound(integer) TO service_role;

-- Counts only: the console never sees message text or recipients.
CREATE OR REPLACE FUNCTION admin.sending_stats(p_days integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  WITH since AS (SELECT now() - make_interval(days => least(greatest(p_days, 1), 90)) AS at),
  out_messages AS (
    SELECT c.account_id, c.channel, m.status, m.created_at
      FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id, since
     WHERE m.created_at >= since.at AND m.sender_type <> 'customer' AND m.content_type <> 'event'
  ),
  channels AS (
    SELECT channel,
           count(*) AS total,
           count(*) FILTER (WHERE status = 'sending') AS pending,
           count(*) FILTER (WHERE status = 'sent') AS sent,
           count(*) FILTER (WHERE status IN ('delivered', 'read')) AS delivered,
           count(*) FILTER (WHERE status = 'failed') AS failed
      FROM out_messages GROUP BY channel
  ),
  days AS (
    SELECT (created_at AT TIME ZONE 'utc')::date AS day, channel, count(*) AS total,
           count(*) FILTER (WHERE status = 'failed') AS failed
      FROM out_messages GROUP BY 1, 2
  ),
  queue AS (
    SELECT channel,
           count(*) FILTER (WHERE status = 'queued') AS queued,
           count(*) FILTER (WHERE status = 'sending') AS sending,
           count(*) FILTER (WHERE status = 'uncertain') AS uncertain,
           count(*) FILTER (WHERE status = 'failed' AND created_at >= since.at) AS failed,
           count(*) FILTER (WHERE status = 'sent' AND created_at >= since.at) AS sent,
           coalesce(sum(throttled) FILTER (WHERE created_at >= since.at), 0) AS throttled,
           min(created_at) FILTER (WHERE status = 'queued') AS oldest_queued,
           min(next_attempt_at) FILTER (WHERE status = 'queued') AS next_attempt
      FROM public.outbound_messages, since GROUP BY channel
  ),
  top AS (
    SELECT a.id, a.name, count(*) AS total, count(*) FILTER (WHERE o.status = 'failed') AS failed
      FROM out_messages o JOIN public.accounts a ON a.id = o.account_id
     GROUP BY a.id, a.name ORDER BY count(*) DESC LIMIT 20
  ),
  attention AS (
    SELECT o.id, a.name AS account_name, o.channel, o.status, o.attempts, o.throttled,
           o.last_error, o.created_at, o.next_attempt_at
      FROM public.outbound_messages o JOIN public.accounts a ON a.id = o.account_id, since
     WHERE o.status IN ('queued', 'uncertain') OR (o.status = 'failed' AND o.created_at >= since.at)
     ORDER BY (o.status = 'uncertain') DESC, (o.status = 'queued') DESC, o.created_at DESC LIMIT 100
  )
  SELECT jsonb_build_object(
    'channels', coalesce((SELECT jsonb_agg(to_jsonb(channels) ORDER BY total DESC) FROM channels), '[]'::jsonb),
    'days', coalesce((SELECT jsonb_agg(to_jsonb(days) ORDER BY day, channel) FROM days), '[]'::jsonb),
    'queue', coalesce((SELECT jsonb_agg(to_jsonb(queue) ORDER BY channel) FROM queue), '[]'::jsonb),
    'top', coalesce((SELECT jsonb_agg(to_jsonb(top) ORDER BY total DESC) FROM top), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(attention)) FROM attention), '[]'::jsonb),
    'smtp', (SELECT count(*) FROM public.email_smtp_events, since WHERE created_at >= since.at),
    'broadcastsPending', (SELECT count(*) FROM public.broadcast_recipients r JOIN public.broadcasts b ON b.id = r.broadcast_id
                           WHERE r.status = 'pending' AND b.status IN ('sending', 'scheduled'))
  )
$$;
REVOKE ALL ON FUNCTION admin.sending_stats(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION admin.sending_stats(integer) TO ogadesk_admin_api;

-- 'retry': send a waiting or uncertain one now. 'cancel': give up on it. Returns the account, or NULL
-- when the row is no longer in a state that allows it.
CREATE OR REPLACE FUNCTION admin.outbound_action(p_id uuid, p_action text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, admin
AS $$
DECLARE
  o public.outbound_messages%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.outbound_messages WHERE id = p_id AND status IN ('queued', 'uncertain') FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_action = 'retry' THEN
    UPDATE public.outbound_messages SET status = 'queued', next_attempt_at = now(), expires_at = greatest(expires_at, now() + interval '1 hour') WHERE id = p_id;
  ELSIF p_action = 'cancel' THEN
    UPDATE public.outbound_messages SET status = 'cancelled', payload = '{}'::jsonb WHERE id = p_id;
    UPDATE public.messages SET status = 'failed', error_title = 'Not sent' WHERE id = o.message_id AND status = 'sending';
    -- A queued email never left, so its allowance goes back. An uncertain one may have: it stays counted.
    IF o.status = 'queued' AND o.channel = 'email' THEN
      PERFORM public.release_email_send(o.account_id, o.payload->>'claim');
    END IF;
  ELSE
    RETURN NULL;
  END IF;
  RETURN o.account_id;
END $$;
REVOKE ALL ON FUNCTION admin.outbound_action(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION admin.outbound_action(uuid, text) TO ogadesk_admin_api;
