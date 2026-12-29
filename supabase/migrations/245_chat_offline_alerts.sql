-- Live chat: when the other person is not there to see a message, they are emailed once at once and then reminded
-- with a growing gap between emails. One row per conversation and side tracks where that streak stands. Additive:
-- nothing reads it until the new code is serving, and the old code never touches it.
CREATE TABLE IF NOT EXISTS public.chat_offline_alerts (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  audience        text NOT NULL CHECK (audience IN ('team', 'visitor')),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- Emails sent in this streak so far.
  streak          integer NOT NULL DEFAULT 0 CHECK (streak >= 0),
  -- Messages written since the last email, waiting for the next one.
  pending         integer NOT NULL DEFAULT 0 CHECK (pending >= 0),
  preview         text,
  last_alert_at   timestamptz,
  next_alert_at   timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, audience)
);

-- The sweep looks for streaks with something waiting whose time has come.
CREATE INDEX IF NOT EXISTS chat_offline_alerts_due_idx ON public.chat_offline_alerts (next_alert_at) WHERE pending > 0;

-- Service role only: no policy for members.
ALTER TABLE public.chat_offline_alerts ENABLE ROW LEVEL SECURITY;
