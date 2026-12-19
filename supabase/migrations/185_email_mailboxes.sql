-- ============================================================
-- 185_email_mailboxes.sql — addresses that receive mail into the inbox, and replies from it
--
--   * email_mailboxes: one PostShiba inbox each. Service-only (holds the webhook secret).
--   * conversations.channel may be 'email'; messages keep the subject and Message-ID.
--   * email_usage + claim_email_send: the daily / monthly sending caps, counted atomically.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_mailboxes (
  id                 uuid PRIMARY KEY,
  account_id         uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  domain_id          uuid NOT NULL REFERENCES public.email_sending_domains(id) ON DELETE CASCADE,
  local_part         text NOT NULL,
  host               text NOT NULL,
  address            text NOT NULL UNIQUE CHECK (address = lower(address)),
  postshiba_inbox_id text,
  webhook_secret     text,                 -- encrypted by the app
  mx_target          text,
  mx_status          text NOT NULL DEFAULT 'pending',
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_mailboxes_account_idx ON public.email_mailboxes (account_id);
ALTER TABLE public.email_mailboxes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_mailboxes FROM anon, authenticated;

ALTER TABLE public.conversations DROP CONSTRAINT IF EXISTS conversations_channel_check;
ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_channel_check CHECK (channel IN ('whatsapp', 'web_chat', 'email')) NOT VALID;
ALTER TABLE public.conversations VALIDATE CONSTRAINT conversations_channel_check;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS email_mailbox_id uuid REFERENCES public.email_mailboxes(id) ON DELETE SET NULL;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS email_subject text;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS email_message_id text;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS email_unverified boolean;

CREATE TABLE IF NOT EXISTS public.email_usage (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  day        date NOT NULL,
  sent       integer NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day)
);
ALTER TABLE public.email_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_usage FROM anon, authenticated;

-- Count one send if both caps allow it (NULL = no cap). Days and months are UTC.
CREATE OR REPLACE FUNCTION public.claim_email_send(p_account uuid, p_daily integer, p_monthly integer)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_day date := (now() AT TIME ZONE 'utc')::date;
  v_today integer;
  v_month integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('email_send:' || p_account::text));
  SELECT coalesce(sum(sent) FILTER (WHERE day = v_day), 0), coalesce(sum(sent), 0)
    INTO v_today, v_month
    FROM public.email_usage WHERE account_id = p_account AND day >= date_trunc('month', v_day)::date;
  IF p_daily IS NOT NULL AND v_today >= p_daily THEN RETURN 'day'; END IF;
  IF p_monthly IS NOT NULL AND v_month >= p_monthly THEN RETURN 'month'; END IF;
  INSERT INTO public.email_usage (account_id, day, sent) VALUES (p_account, v_day, 1)
  ON CONFLICT (account_id, day) DO UPDATE SET sent = public.email_usage.sent + 1;
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.claim_email_send(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_email_send(uuid, integer, integer) TO service_role;
