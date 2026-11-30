// What an integration leaves behind in a conversation besides its custom-table row (see records.ts): the contact's
// custom fields and a one-line event in the inbox thread. Shared by Google Calendar bookings and Paystack payments.
// Best effort: nothing here may make a booking or a payment link fail.

import type { SupabaseClient } from '@supabase/supabase-js'

import { writeContactCustomFields } from '@/lib/custom-fields/contact-values'
import { encodeEventLine, type ActivityKind } from './event-line'

export { encodeEventLine, parseEventLine, EVENT_PREFIX, type ActivityKind } from './event-line'

export async function contactOfConversation(db: SupabaseClient, conversationId: string | null | undefined): Promise<string | null> {
  if (!conversationId) return null
  const { data } = await db.from('conversations').select('contact_id').eq('id', conversationId).maybeSingle()
  return (data?.contact_id as string | null) ?? null
}

export async function contactBrief(db: SupabaseClient, contactId: string | null): Promise<{ name: string | null; phone: string | null }> {
  if (!contactId) return { name: null, phone: null }
  const { data } = await db.from('contacts').select('name, phone').eq('id', contactId).maybeSingle()
  return { name: (data?.name as string | null) ?? null, phone: (data?.phone as string | null) || null }
}

export async function setContactFields(db: SupabaseClient, accountId: string, contactId: string | null, fields: Record<string, unknown>): Promise<void> {
  if (!contactId) return
  try {
    await writeContactCustomFields(db, accountId, contactId, fields)
  } catch {
    /* best effort */
  }
}

// ---------------------------------------------------------------- inbox event lines (marker format: ./event-line.ts)

export async function addEventLine(db: SupabaseClient, conversationId: string | null, kind: ActivityKind, params: Record<string, string | number | null>): Promise<void> {
  if (!conversationId) return
  try {
    await db.from('messages').insert({ conversation_id: conversationId, sender_type: 'bot', content_type: 'event', content_text: encodeEventLine(kind, params), status: 'sent' })
    // Surface the thread (and give the list a readable preview).
    await db.from('conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId)
  } catch (e) {
    console.error('[activity] event line failed:', e instanceof Error ? e.message : e)
  }
}

/** The AI agent's display name (for "booked by"); null when unknown. Best effort. */
export async function agentNameOf(db: SupabaseClient, agentId: string | null | undefined): Promise<string | null> {
  if (!agentId) return null
  try {
    const { data } = await db.from('ai_agents').select('name').eq('id', agentId).maybeSingle()
    return ((data as { name?: string | null } | null)?.name ?? '').trim() || null
  } catch {
    return null
  }
}
