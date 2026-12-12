-- ============================================================
-- 168_auto_tagging.sql: suggest (or apply) tags from what a customer wrote.
--   * accounts.auto_tag_mode: 'suggest' (default, on for everyone) | 'auto' | 'hybrid' | 'off'
--   * accounts.auto_tag_min_confidence: how sure the AI must be before 'auto' / 'hybrid' apply a tag by themselves
--   * accounts.auto_tag_allow_new: may the AI propose a tag the workspace does not have yet (always needs a click)
--   * conversation_tag_suggestions: one row per suggested / auto-applied tag for a chat
--   * conversation_tag_scans: when a chat was last looked at, so it is only looked at again after a new customer message
--   * ai_usage_log.mode += 'auto_tag'. Scans use the workspace's AI credits like any other platform AI call.
--   * auto_tag_candidates(limit): quiet chats with a new customer message. service_role only (the cron).
-- Idempotent.
-- ============================================================

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS auto_tag_mode text NOT NULL DEFAULT 'suggest',
  ADD COLUMN IF NOT EXISTS auto_tag_min_confidence numeric NOT NULL DEFAULT 0.8,
  ADD COLUMN IF NOT EXISTS auto_tag_allow_new boolean NOT NULL DEFAULT false;
ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_auto_tag_mode_check;
ALTER TABLE public.accounts ADD CONSTRAINT accounts_auto_tag_mode_check CHECK (auto_tag_mode IN ('off', 'suggest', 'auto', 'hybrid'));
ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_auto_tag_confidence_check;
ALTER TABLE public.accounts ADD CONSTRAINT accounts_auto_tag_confidence_check CHECK (auto_tag_min_confidence >= 0.5 AND auto_tag_min_confidence <= 1);

CREATE TABLE IF NOT EXISTS public.conversation_tag_suggestions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  contact_id      uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  tag_id          uuid REFERENCES public.tags(id) ON DELETE CASCADE,
  proposed_name   text CHECK (proposed_name IS NULL OR length(proposed_name) BETWEEN 1 AND 60),
  confidence      numeric NOT NULL DEFAULT 0 CHECK (confidence >= 0 AND confidence <= 1),
  reason          text NOT NULL DEFAULT '' CHECK (length(reason) <= 200),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed', 'auto_applied')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  decided_at      timestamptz,
  decided_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CHECK ((tag_id IS NOT NULL) <> (proposed_name IS NOT NULL))
);
-- A tag is suggested once per chat, so a dismissed one never comes back.
CREATE UNIQUE INDEX IF NOT EXISTS conversation_tag_suggestions_tag_idx
  ON public.conversation_tag_suggestions (conversation_id, tag_id) WHERE tag_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS conversation_tag_suggestions_name_idx
  ON public.conversation_tag_suggestions (conversation_id, lower(proposed_name)) WHERE proposed_name IS NOT NULL;
CREATE INDEX IF NOT EXISTS conversation_tag_suggestions_open_idx
  ON public.conversation_tag_suggestions (conversation_id) WHERE status IN ('pending', 'auto_applied');

ALTER TABLE public.conversation_tag_suggestions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS conversation_tag_suggestions_select ON public.conversation_tag_suggestions;
CREATE POLICY conversation_tag_suggestions_select ON public.conversation_tag_suggestions FOR SELECT USING (public.is_account_member(account_id, 'viewer'));
DROP POLICY IF EXISTS conversation_tag_suggestions_update ON public.conversation_tag_suggestions;
CREATE POLICY conversation_tag_suggestions_update ON public.conversation_tag_suggestions FOR UPDATE
  USING (public.is_account_member(account_id, 'agent')) WITH CHECK (public.is_account_member(account_id, 'agent'));
GRANT SELECT, UPDATE ON public.conversation_tag_suggestions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversation_tag_suggestions TO service_role;
SELECT public.enforce_workspace_scope('public.conversation_tag_suggestions'::regclass);

CREATE TABLE IF NOT EXISTS public.conversation_tag_scans (
  conversation_id       uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  account_id            uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  last_scanned_message_at timestamptz NOT NULL,
  scanned_at            timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.conversation_tag_scans ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversation_tag_scans TO service_role;
SELECT public.enforce_workspace_scope('public.conversation_tag_scans'::regclass);

-- Logged like every AI call; ai_credit_status already counts every platform row, whatever its mode.
ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'playground', 'embed', 'assistant', 'auto_tag'));

-- Chats whose latest customer message is at least 3 minutes old (the customer has paused) and has not been looked at yet.
CREATE OR REPLACE FUNCTION public.auto_tag_candidates(p_limit integer DEFAULT 10)
RETURNS TABLE (account_id uuid, conversation_id uuid, last_customer_at timestamptz)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT c.account_id, c.id, lm.last_at
    FROM conversations c
    JOIN accounts a ON a.id = c.account_id AND a.auto_tag_mode <> 'off'
    CROSS JOIN LATERAL (
      SELECT max(m.created_at) AS last_at FROM messages m
       WHERE m.conversation_id = c.id AND m.sender_type = 'customer' AND m.content_type = 'text'
         AND m.created_at > now() - interval '2 days'
    ) lm
    LEFT JOIN conversation_tag_scans s ON s.conversation_id = c.id
   WHERE lm.last_at IS NOT NULL
     AND lm.last_at < now() - interval '3 minutes'
     AND (s.conversation_id IS NULL OR s.last_scanned_message_at < lm.last_at)
   ORDER BY lm.last_at
   LIMIT greatest(1, least(coalesce(p_limit, 10), 50))
$$;
REVOKE ALL ON FUNCTION public.auto_tag_candidates(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_tag_candidates(integer) TO service_role;
