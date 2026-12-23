-- ============================================================
-- 200_ai_skip_reason.sql: when the AI could not or would not answer the last
-- message, say why on the conversation so the inbox banner can tell the team
-- instead of claiming "replying automatically". Additive and idempotent.
-- Also: email conversations showed the subject ("Re: Hello") as their latest
-- message; point them at the newest real message text.
-- ============================================================
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS ai_skip_reason text;

UPDATE public.conversations c
SET last_message_text = left(m.content_text, 200)
FROM (
  SELECT DISTINCT ON (conversation_id) conversation_id, content_text
  FROM public.messages
  WHERE content_type <> 'event' AND content_text IS NOT NULL AND content_text <> ''
  ORDER BY conversation_id, created_at DESC
) m
WHERE c.channel = 'email'
  AND m.conversation_id = c.id
  AND c.last_message_text IS DISTINCT FROM left(m.content_text, 200);
