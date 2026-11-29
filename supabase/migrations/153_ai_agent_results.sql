-- ============================================================
-- 153_ai_agent_results.sql: what the AI agents achieve (Results block on the Insights tab, dashboard card).
--
--   A chat is "resolved by AI" when the AI replied, never handed it off, no teammate wrote in it afterwards,
--   and it is closed or the customer has been quiet for 24 hours. A chat the AI handed off, or where a teammate
--   wrote after the AI's first reply, counts as "handed off". Anything else still in flight is "open".
--
--   * accounts.ai_minutes_per_chat: the one assumption behind "hours saved" (editable, default 5).
--   * ai_agent_results(account, days) = {
--       minutes_per_chat,
--       agents: [{agent_id, handled, resolved, handed_off, open, reasons{}, nudges, actions, up, down, tokens, cost_usd}],
--       series: [{day, resolved, handed_off}]
--     }
-- SECURITY INVOKER: row-level security decides who sees what (admins read the log). Idempotent.
-- ============================================================

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS ai_minutes_per_chat integer NOT NULL DEFAULT 5;
ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_ai_minutes_per_chat_check;
ALTER TABLE public.accounts ADD CONSTRAINT accounts_ai_minutes_per_chat_check
  CHECK (ai_minutes_per_chat BETWEEN 1 AND 240);

CREATE OR REPLACE FUNCTION public.ai_agent_results(p_account uuid, p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH since AS (SELECT now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90))) AS t),
  per_conv AS (
    SELECT l.conversation_id,
           (array_agg(l.agent_id ORDER BY l.created_at DESC))[1] AS agent_id,
           min(l.created_at) FILTER (WHERE l.outcome = 'replied') AS first_reply,
           bool_or(l.outcome = 'handoff') AS handed_off,
           (array_agg(l.handoff_reason ORDER BY l.created_at DESC) FILTER (WHERE l.outcome = 'handoff'))[1] AS reason,
           max(l.created_at) AS last_at
      FROM ai_reply_log l, since
     WHERE l.account_id = p_account AND l.created_at >= since.t
       AND l.conversation_id IS NOT NULL AND l.outcome IN ('replied', 'handoff')
     GROUP BY l.conversation_id
  ),
  classified AS (
    SELECT pc.conversation_id, pc.agent_id, pc.reason, pc.last_at,
           CASE
             WHEN pc.handed_off THEN 'handed_off'
             WHEN pc.first_reply IS NOT NULL AND EXISTS (
                    SELECT 1 FROM messages m
                     WHERE m.conversation_id = pc.conversation_id AND m.sender_type = 'agent'
                       AND m.ai_generated = false AND m.content_type <> 'event' AND m.created_at >= pc.first_reply
                  ) THEN 'handed_off'
             WHEN c.status = 'closed' OR coalesce(c.last_message_at, pc.last_at) < now() - interval '24 hours' THEN 'resolved'
             ELSE 'open'
           END AS state
      FROM per_conv pc
      JOIN conversations c ON c.id = pc.conversation_id AND c.account_id = p_account
  ),
  reasons AS (
    SELECT agent_id, reason, count(*) AS n
      FROM classified WHERE state = 'handed_off' AND reason IS NOT NULL GROUP BY agent_id, reason
  ),
  actions AS (
    SELECT agent_id, builtin, count(*) AS n
      FROM ai_tool_calls t, since
     WHERE t.account_id = p_account AND t.created_at >= since.t AND t.builtin IS NOT NULL
       AND t.status IN ('ok', 'approved') AND t.mode = 'auto_reply'
     GROUP BY agent_id, builtin
  ),
  nudges AS (
    SELECT agent_id, count(*) AS n FROM ai_reply_log l, since
     WHERE l.account_id = p_account AND l.created_at >= since.t AND l.outcome = 'followup' GROUP BY agent_id
  ),
  thumbs AS (
    SELECT agent_id, count(*) FILTER (WHERE rating = 'up') AS up, count(*) FILTER (WHERE rating = 'down') AS down
      FROM ai_message_feedback f, since
     WHERE f.account_id = p_account AND f.created_at >= since.t GROUP BY agent_id
  ),
  usage AS (
    SELECT agent_id, coalesce(sum(total_tokens), 0) AS tokens, coalesce(sum(cost_usd), 0) AS cost
      FROM ai_usage_log u, since
     WHERE u.account_id = p_account AND u.created_at >= since.t AND u.mode = 'auto_reply' GROUP BY agent_id
  ),
  agent_ids AS (SELECT DISTINCT agent_id FROM classified),
  by_agent AS (
    SELECT a.agent_id,
           count(c.*) AS handled,
           count(c.*) FILTER (WHERE c.state = 'resolved') AS resolved,
           count(c.*) FILTER (WHERE c.state = 'handed_off') AS handed_off,
           count(c.*) FILTER (WHERE c.state = 'open') AS open
      FROM agent_ids a LEFT JOIN classified c ON c.agent_id IS NOT DISTINCT FROM a.agent_id
     GROUP BY a.agent_id
  ),
  by_day AS (
    SELECT (last_at AT TIME ZONE 'UTC')::date AS day,
           count(*) FILTER (WHERE state = 'resolved') AS resolved,
           count(*) FILTER (WHERE state = 'handed_off') AS handed_off
      FROM classified WHERE state <> 'open' GROUP BY 1
  )
  SELECT jsonb_build_object(
    'minutes_per_chat', coalesce((SELECT ai_minutes_per_chat FROM accounts WHERE id = p_account), 5),
    'agents', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'agent_id', b.agent_id, 'handled', b.handled, 'resolved', b.resolved, 'handed_off', b.handed_off, 'open', b.open,
        'reasons', coalesce((SELECT jsonb_object_agg(r.reason, r.n) FROM reasons r WHERE r.agent_id IS NOT DISTINCT FROM b.agent_id), '{}'::jsonb),
        'nudges', coalesce((SELECT n FROM nudges x WHERE x.agent_id IS NOT DISTINCT FROM b.agent_id), 0),
        'actions', coalesce((SELECT jsonb_object_agg(a.builtin, a.n) FROM actions a WHERE a.agent_id IS NOT DISTINCT FROM b.agent_id), '{}'::jsonb),
        'up', coalesce((SELECT up FROM thumbs x WHERE x.agent_id IS NOT DISTINCT FROM b.agent_id), 0),
        'down', coalesce((SELECT down FROM thumbs x WHERE x.agent_id IS NOT DISTINCT FROM b.agent_id), 0),
        'tokens', coalesce((SELECT tokens FROM usage x WHERE x.agent_id IS NOT DISTINCT FROM b.agent_id), 0),
        'cost_usd', coalesce((SELECT cost FROM usage x WHERE x.agent_id IS NOT DISTINCT FROM b.agent_id), 0)
      ) ORDER BY b.handled DESC) FROM by_agent b), '[]'::jsonb),
    'series', coalesce((SELECT jsonb_agg(jsonb_build_object('day', day, 'resolved', resolved, 'handed_off', handed_off) ORDER BY day) FROM by_day), '[]'::jsonb)
  )
$$;
REVOKE ALL ON FUNCTION public.ai_agent_results(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_agent_results(uuid, integer) TO authenticated, service_role;
