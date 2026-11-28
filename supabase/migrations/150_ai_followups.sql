-- ============================================================
-- 150_ai_followups.sql: an agent can send ONE gentle nudge when a customer goes quiet.
--   * ai_agents.followup_after_hours: NULL = off (the default). Otherwise how long after the AI's last message
--     (1-20 h; free-text WhatsApp only works within 24 h of the customer's last message).
--   * ai_agents.followup_tag_id: optional, only nudge chats whose contact has this tag.
--   * conversations.ai_followup_count / ai_followup_at: at most one nudge per conversation; the app claims it with
--     an atomic UPDATE so two cron runs never double send.
--   * ai_reply_log.outcome += 'followup'.
--   * ai_followup_candidates(limit): open WhatsApp chats nobody is handling, whose last message is the AI's, that are
--     past the agent's wait and still inside the 24 h window. The app re-checks and filters (tag, opt-out, hours).
-- Idempotent.
-- ============================================================
ALTER TABLE public.ai_agents ADD COLUMN IF NOT EXISTS followup_after_hours integer;
ALTER TABLE public.ai_agents DROP CONSTRAINT IF EXISTS ai_agents_followup_after_hours_check;
ALTER TABLE public.ai_agents ADD CONSTRAINT ai_agents_followup_after_hours_check
  CHECK (followup_after_hours IS NULL OR followup_after_hours BETWEEN 1 AND 20);
ALTER TABLE public.ai_agents ADD COLUMN IF NOT EXISTS followup_tag_id uuid REFERENCES public.tags(id) ON DELETE SET NULL;

ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS ai_followup_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS ai_followup_at timestamptz;
CREATE INDEX IF NOT EXISTS conversations_followup_idx ON public.conversations (last_inbound_at DESC)
  WHERE status = 'open' AND channel = 'whatsapp' AND ai_followup_count = 0 AND assigned_agent_id IS NULL AND NOT ai_autoreply_disabled;

ALTER TABLE public.ai_reply_log DROP CONSTRAINT IF EXISTS ai_reply_log_outcome_check;
ALTER TABLE public.ai_reply_log ADD CONSTRAINT ai_reply_log_outcome_check
  CHECK (outcome IN ('replied', 'handoff', 'skipped_fallback', 'error', 'followup'));

CREATE OR REPLACE FUNCTION public.ai_followup_candidates(p_limit integer DEFAULT 20)
RETURNS TABLE (conversation_id uuid, account_id uuid, contact_id uuid, agent_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, c.account_id, c.contact_id, m.ai_agent_id
  FROM conversations c
  JOIN LATERAL (
    SELECT x.ai_generated, x.ai_agent_id, x.created_at
    FROM messages x
    WHERE x.conversation_id = c.id
    ORDER BY x.created_at DESC
    LIMIT 1
  ) m ON true
  JOIN ai_agents a
    ON a.id = m.ai_agent_id AND a.is_active AND a.auto_reply_enabled AND a.followup_after_hours IS NOT NULL
  WHERE c.status = 'open'
    AND c.channel = 'whatsapp'
    AND c.assigned_agent_id IS NULL
    AND NOT c.ai_autoreply_disabled
    AND c.ai_followup_count = 0
    AND m.ai_generated
    AND m.created_at <= now() - make_interval(hours => a.followup_after_hours)
    AND c.last_inbound_at IS NOT NULL
    AND c.last_inbound_at > now() - interval '23 hours 45 minutes'
  ORDER BY m.created_at
  LIMIT GREATEST(1, LEAST(p_limit, 100));
$$;
REVOKE ALL ON FUNCTION public.ai_followup_candidates(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_followup_candidates(integer) TO service_role;
