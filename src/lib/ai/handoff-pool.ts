import type { SupabaseClient } from '@supabase/supabase-js'

import { dispatchConversationAssigned } from '@/lib/automations/assigned'
// ============================================================
// Who gets a chat when an AI agent hands off.
//   - the agent has a pool of humans: the next one in turn who is online
//     (next_handoff_assignee, migration 137);
//   - nobody in the pool is online: the chat stays in the shared queue and
//     the whole pool is told (see handoff-notify.ts), so whoever is free picks it up;
//   - no pool: the agent's single legacy handoff person, if any.
// Never overwrites an existing human assignee.
// ============================================================

export interface HandoffResult {
  /** The human the chat was assigned to; null = shared queue. */
  assignedTo: string | null
  /** The agent's pool of humans (empty when it has none). Who gets told is decided in handoff-notify.ts. */
  pool: string[]
}

export async function assignHandoff(
  db: SupabaseClient,
  args: {
    accountId: string
    conversationId: string
    contactId: string | null
    agentId: string | null | undefined
    /** The agent's older single handoff person (used when it has no pool). */
    legacyAssigneeId: string | null | undefined
  },
): Promise<HandoffResult> {
  const { conversationId, agentId } = args
  let pool: string[] = []
  if (agentId) {
    const { data } = await db
      .from('ai_agent_handoff_members')
      .select('user_id')
      .eq('agent_id', agentId)
      .order('position')
    pool = ((data ?? []) as { user_id: string }[]).map((m) => m.user_id)
  }

  let assignee: string | null = null
  if (pool.length > 0 && agentId) {
    const { data, error } = await db.rpc('next_handoff_assignee', { p_agent: agentId })
    if (error) console.error('[ai handoff] next_handoff_assignee failed:', error)
    assignee = (typeof data === 'string' && data) || null
  } else if (args.legacyAssigneeId) {
    assignee = args.legacyAssigneeId
  }

  if (assignee) {
    // Assigning fires `on_conversation_assigned`, which notifies them.
    const { data: changed } = await db
      .from('conversations')
      .update({ assigned_agent_id: assignee })
      .eq('id', conversationId)
      .is('assigned_agent_id', null)
      .select('id')
    if (((changed ?? []) as unknown[]).length > 0) await dispatchConversationAssigned(db, args.accountId, conversationId, assignee)
    return { assignedTo: assignee, pool }
  }

  // Nobody online (or no pool): the chat stays in the shared queue.
  return { assignedTo: null, pool }
}
