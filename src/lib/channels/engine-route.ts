import type { SupabaseClient } from '@supabase/supabase-js'

import { sendEmailMessage, sendWebChatMessage } from '@/lib/channels/dispatch'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'

// ============================================================
// Flows, automations and the AI reply were written against WhatsApp: their
// senders look up the contact's phone and call Meta. A website-chat
// conversation has no WhatsApp thread, and messaging the phone a visitor typed
// would be wrong, so each sender asks this first: "is this a web chat?" and, if
// so, hands the message to the web-chat dispatcher instead.
// ============================================================

/**
 * True when the conversation is a website live chat (scoped to the account).
 * Throws for an email thread: the engines do not send on email yet, and falling through would
 * WhatsApp the contact from their email thread.
 */
export async function isWebChatConversation(db: SupabaseClient, accountId: string, conversationId: string): Promise<boolean> {
  const { data } = await db.from('conversations').select('channel').eq('id', conversationId).eq('account_id', accountId).maybeSingle()
  const channel = (data as { channel?: string | null } | null)?.channel
  if (channel === 'email') throw new Error('Automated replies are not available on email conversations yet.')
  return channel === 'web_chat'
}

/**
 * The AI's reply on an email thread. Flows and automations still may not send on email (they throw above);
 * only the AI reply is allowed, and its loop guards live in src/lib/inbound/email-ai.ts.
 */
export async function sendAiEmailReply(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  msg: { text: string; aiAgentId?: string | null; aiSources?: unknown[] | null },
): Promise<{ whatsapp_message_id: string } | null> {
  const { data } = await db.from('conversations').select('channel').eq('id', conversationId).eq('account_id', accountId).maybeSingle()
  if ((data as { channel?: string | null } | null)?.channel !== 'email') return null
  const r = await sendEmailMessage(db, accountId, conversationId, { messageType: 'text', contentText: msg.text, bot: true, aiGenerated: true, aiAgentId: msg.aiAgentId, aiSources: msg.aiSources })
  return { whatsapp_message_id: r.externalId }
}

export type EngineWebChatMessage =
  | { type: 'text'; text: string; aiGenerated?: boolean; aiAgentId?: string | null; aiSources?: unknown[] | null }
  | { type: 'image'; url: string; caption?: string }
  | { type: 'interactive'; payload: InteractiveMessagePayload }

/**
 * Send an engine message into a web chat. Returns the id the engines record
 * (`whatsapp_message_id` for them), which is also stored on the row.
 */
export async function sendEngineWebChat(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  msg: EngineWebChatMessage,
): Promise<{ whatsapp_message_id: string }> {
  const base = { bot: true as const }
  const r =
    msg.type === 'text'
      ? await sendWebChatMessage(db, accountId, conversationId, { ...base, messageType: 'text', contentText: msg.text, aiGenerated: msg.aiGenerated, aiAgentId: msg.aiAgentId, aiSources: msg.aiSources })
      : msg.type === 'image'
        ? await sendWebChatMessage(db, accountId, conversationId, { ...base, messageType: 'image', mediaUrl: msg.url, contentText: msg.caption })
        : await sendWebChatMessage(db, accountId, conversationId, { ...base, messageType: 'interactive', interactivePayload: msg.payload })
  return { whatsapp_message_id: r.externalId }
}
