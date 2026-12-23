import type { SupabaseClient } from '@supabase/supabase-js'

/** Why the AI did not answer the latest message. Shown in the inbox so nobody waits for a reply that is not coming. */
export type AiSkipReason =
  | 'unverified_sender'
  | 'automated_email'
  | 'no_reply_address'
  | 'own_address'
  | 'agent_off'
  | 'contact_blocked'
  | 'rate_limited'
  | 'handled_by_other'
  | 'error'

export const AI_SKIP_REASONS: readonly AiSkipReason[] = [
  'unverified_sender', 'automated_email', 'no_reply_address', 'own_address', 'agent_off', 'contact_blocked', 'rate_limited', 'handled_by_other', 'error',
]

/** Records (or with null, clears) the reason on the conversation. Best-effort: never throws, never delays a reply. */
export async function noteAiSkip(db: SupabaseClient, conversationId: string, reason: AiSkipReason | null): Promise<void> {
  try {
    const { error } = await db.from('conversations').update({ ai_skip_reason: reason }).eq('id', conversationId)
    if (error) console.error('[ai skip reason] update failed:', error.message)
  } catch (err) {
    console.error('[ai skip reason] update threw:', err)
  }
}
