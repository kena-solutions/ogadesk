// A broadcast is a message we sent the customer, so it belongs in their chat.
// Best-effort: the message has already reached WhatsApp, so a failure to save it
// is logged and never turns a delivered recipient into a failed one.

import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { isUniqueViolation } from '@/lib/contacts/dedupe'
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'
import { templateContentText, templateHeaderMediaUrl } from '@/lib/whatsapp/template-body'
import { applyPendingMessageStatuses } from '@/lib/whatsapp/message-status-sync'
import type { MessageTemplate } from '@/types'

export interface BroadcastMessage {
  accountId: string
  contactId: string
  /** Who started the broadcast. */
  userId: string
  /** The number it was sent from. */
  configId: string | null
  templateName: string
  templateRow: MessageTemplate | null
  params: string[]
  messageParams?: unknown
  waMessageId: string
}

export async function recordBroadcastMessage(db: SupabaseClient, m: BroadcastMessage): Promise<void> {
  try {
    // A chat that did not exist starts closed, so a large broadcast does not fill
    // the open inbox. It reopens when the customer replies; existing chats keep their status.
    const { id: conversationId } = await findOrCreateConversationRow(db, m.accountId, m.contactId, m.userId, {
      whatsappConfigId: m.configId,
      quiet: true,
    })
    const text = templateContentText(m.templateRow, m.params)
    const { error } = await db.from('messages').insert({
      conversation_id: conversationId,
      sender_type: 'agent',
      sender_id: m.userId,
      content_type: 'template',
      content_text: text,
      media_url: templateHeaderMediaUrl(m.templateRow, m.messageParams),
      template_name: m.templateName,
      message_id: m.waMessageId,
      status: 'sent',
    })
    // Already saved (the same send recorded twice): nothing else to do.
    if (error && isUniqueViolation(error)) return
    if (error) throw new Error(error.message)

    const now = new Date().toISOString()
    await db
      .from('conversations')
      .update({ last_message_text: text || '[template]', last_message_at: now, updated_at: now })
      .eq('id', conversationId)
      .eq('account_id', m.accountId)

    // A delivery or read receipt can arrive before the row exists.
    await applyPendingMessageStatuses(supabaseAdmin(), m.accountId, m.waMessageId)
  } catch (err) {
    console.error('[broadcast] could not save the message to the chat:', err instanceof Error ? err.message : err)
  }
}
