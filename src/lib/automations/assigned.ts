import type { SupabaseClient } from '@supabase/supabase-js'

import { runAutomationsForTrigger } from './engine'

/**
 * Fires the "conversation assigned" trigger. Call it where a person, a form, the AI or a flow assigns a chat,
 * not from an automation's own assign step (two automations could hand a chat back and forth). Never throws.
 * `db` is the caller's client, already entitled to read the conversation.
 */
export async function dispatchConversationAssigned(db: SupabaseClient, accountId: string, conversationId: string, agentId: string): Promise<void> {
  try {
    const { data } = await db.from('conversations').select('contact_id, channel').eq('id', conversationId).eq('account_id', accountId).maybeSingle()
    const conversation = data as { contact_id: string | null; channel?: 'whatsapp' | 'web_chat' | 'email' | null } | null
    if (!conversation) return
    await runAutomationsForTrigger({
      accountId,
      triggerType: 'conversation_assigned',
      contactId: conversation.contact_id,
      // The run belongs to this thread, so on an email thread it may answer by email.
      context: { conversation_id: conversationId, agent_id: agentId, channel: conversation.channel ?? 'whatsapp' },
    })
  } catch (err) {
    console.error('[automations] assigned dispatch failed:', err instanceof Error ? err.message : err)
  }
}
