-- ============================================================
-- 188_email_smtp.sql — SMTP logins for a workspace's own apps (paid plans)
--
--   * email_smtp_credentials: one PostShiba login per workspace. The password is never stored.
--   * email_smtp_events: reports already counted, so a retried report counts once.
--   * record_smtp_send: counts one sent email and says when the login has to be switched off.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_smtp_credentials (
  account_id    uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  postshiba_id  text,
  cluster_id    text NOT NULL,
  username      text,
  enabled       boolean NOT NULL DEFAULT true,
  off_reason    text,                       -- 'limit' | 'plan' while switched off
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.email_smtp_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_smtp_credentials FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.email_smtp_events (
  event_id   text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_smtp_events_created_idx ON public.email_smtp_events (created_at);
ALTER TABLE public.email_smtp_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_smtp_events FROM anon, authenticated;

-- The email has already left, so it is always counted: from the plan while there is room, then from
-- bought credits. 'over' = nothing is left, switch the login off. 'duplicate' = already counted.
CREATE OR REPLACE FUNCTION public.record_smtp_send(p_account uuid, p_event text, p_daily integer, p_monthly integer)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_day date := (now() AT TIME ZONE 'utc')::date;
  v_today integer;
  v_month integer;
  v_balance integer;
BEGIN
  INSERT INTO public.email_smtp_events (event_id, account_id) VALUES (p_event, p_account) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('email_send:' || p_account::text));
  SELECT coalesce(sum(sent) FILTER (WHERE day = v_day), 0), coalesce(sum(sent), 0)
    INTO v_today, v_month
    FROM public.email_usage WHERE account_id = p_account AND day >= date_trunc('month', v_day)::date;
  SELECT coalesce((SELECT balance FROM public.email_credits WHERE account_id = p_account), 0) INTO v_balance;

  IF (p_daily IS NOT NULL AND v_today >= p_daily) OR (p_monthly IS NOT NULL AND v_month >= p_monthly) THEN
    IF v_balance > 0 THEN
      UPDATE public.email_credits SET balance = balance - 1, updated_at = now() WHERE account_id = p_account;
      RETURN CASE WHEN v_balance > 1 THEN 'ok' ELSE 'over' END;
    END IF;
  END IF;
  INSERT INTO public.email_usage (account_id, day, sent) VALUES (p_account, v_day, 1)
  ON CONFLICT (account_id, day) DO UPDATE SET sent = public.email_usage.sent + 1;
  IF v_balance = 0 AND ((p_daily IS NOT NULL AND v_today + 1 >= p_daily) OR (p_monthly IS NOT NULL AND v_month + 1 >= p_monthly)) THEN
    RETURN 'over';
  END IF;
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.record_smtp_send(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_smtp_send(uuid, text, integer, integer) TO service_role;
