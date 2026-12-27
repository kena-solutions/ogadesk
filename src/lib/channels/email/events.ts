import type { SupabaseClient } from '@supabase/supabase-js'

import { SITE_URL } from '@/lib/seo'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import { encrypt } from '@/lib/whatsapp/encryption'

import { isOurSend } from './marker'
import type { PostShibaClient } from './postshiba'
import { countSmtpSend } from './smtp'

// Delivery reports from PostShiba (SendGrid-shaped array), applied to the replies they are about.

export const EVENT_TYPES = ['processed', 'delivered', 'bounce', 'dropped', 'spamreport'] as const
const MAX_EVENTS = 500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Creates the platform's endpoint once. The row is claimed first so two cron runs cannot both create one. */
export async function ensureEventEndpoint(db: SupabaseClient, client: PostShibaClient): Promise<void> {
  const { data } = await db.from('email_event_endpoint').select('secret').eq('id', 1).maybeSingle()
  if ((data as { secret?: string | null } | null)?.secret) return
  const { error: claim } = await db.from('email_event_endpoint').insert({ id: 1 })
  if (claim) {
    // Someone else is creating it, or an earlier run died half way: clear a claim older than an hour.
    await db.from('email_event_endpoint').delete().eq('id', 1).is('secret', null).lt('created_at', new Date(Date.now() - 3_600_000).toISOString())
    return
  }
  try {
    const made = await client.createEventEndpoint(`${SITE_URL}/api/channels/email/events`, EVENT_TYPES)
    if (!made.secret) throw new Error('no signing secret in the answer')
    const { error } = await db.from('email_event_endpoint').update({ endpoint_id: made.id, secret: encrypt(made.secret) }).eq('id', 1)
    if (error) throw new Error(error.message)
  } catch (err) {
    await db.from('email_event_endpoint').delete().eq('id', 1)
    throw err
  }
}

export interface DeliveryEvent {
  type: (typeof EVENT_TYPES)[number]
  /** Our own message id, when the report echoes it. */
  ref: string | null
  providerId: string | null
  tenantId: string | null
  reason: string | null
  /** PostShiba's id for this report, so a retry counts once. */
  eventId: string | null
  /** Proof that the inbox sent it (see marker.ts). */
  marker: string | null
  /** A bounce that will keep happening: the address does not work. */
  hard?: boolean
}

const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')

export function parseDeliveryEvents(payload: unknown): DeliveryEvent[] {
  if (!Array.isArray(payload)) return []
  return payload.slice(0, MAX_EVENTS).flatMap((raw): DeliveryEvent[] => {
    const e = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const type = EVENT_TYPES.find((t) => t === e.event)
    if (!type) return []
    const ref = str(e.ogadesk_message ?? (e.unique_args as Record<string, unknown> | undefined)?.ogadesk_message)
    return [{
      type,
      ref: UUID.test(ref) ? ref : null,
      providerId: str(e.sg_message_id) || str(e.message_id) || null,
      tenantId: str(e.tenant_id) || null,
      eventId: str(e.sg_event_id) || null,
      marker: str(e.ogadesk_sig ?? (e.unique_args as Record<string, unknown> | undefined)?.ogadesk_sig) || null,
      ...(type === 'bounce' && e.type === 'bounce' ? { hard: true } : {}),
      reason: (str(e.reason) || str(e.response)).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 300) || null,
    }]
  })
}

const FAILURE: Partial<Record<DeliveryEvent['type'], string>> = {
  bounce: 'The email bounced',
  dropped: 'The email was not sent',
  spamreport: 'Marked as spam by the recipient',
}

/** Returns how many replies changed. A failure is final: a late "delivered" never clears it. */
export async function applyDeliveryEvents(db: SupabaseClient, events: DeliveryEvent[], client: PostShibaClient | null = null): Promise<number> {
  let changed = 0
  for (const event of events) {
    if (event.type === 'processed') {
      // Every accepted email reports "processed"; those the inbox did not send came over SMTP.
      if (isOurSend(event.ref, event.marker) || !event.tenantId || !event.eventId) continue
      if (event.providerId) {
        const { data } = await db.from('messages').select('id').eq('email_provider_id', event.providerId).limit(1)
        if ((data as unknown[] | null)?.length) continue
      }
      await countSmtpSend(db, client, event.tenantId, event.eventId)
      continue
    }
    const column = event.ref ? 'id' : 'email_provider_id'
    const value = event.ref ?? event.providerId
    if (!value) continue
    const { data } = await db.from('messages').select('id, conversation_id, conversation:conversations!inner(account_id, contact_id, contact:contacts(email))').eq(column, value).like('message_id', 'email:out:%').maybeSingle()
    const message = data as unknown as { id: string; conversation_id: string; conversation: { account_id: string; contact_id: string; contact: { email: string | null } | null } } | null
    if (!message) continue
    // A report for one workspace's tenant must not touch another's message.
    if (event.tenantId) {
      const { data: tenant } = await db.from('email_tenants').select('postshiba_tenant_id').eq('account_id', message.conversation.account_id).maybeSingle()
      if ((tenant as { postshiba_tenant_id?: string } | null)?.postshiba_tenant_id !== event.tenantId) continue
    }
    // As for campaigns: a dead address or a spam report opts the contact out of later ones.
    if (event.type === 'spamreport' || event.hard) {
      const { error } = await db.from('contacts').update({ email_unsubscribed_at: new Date().toISOString() })
        .eq('id', message.conversation.contact_id).eq('account_id', message.conversation.account_id).is('email_unsubscribed_at', null)
      if (error) throw new Error(`contact update failed: ${error.message}`)
    }
    const title = FAILURE[event.type]
    const update = db.from('messages').update(title ? { status: 'failed', error_title: title, error_details: event.reason } : { status: 'delivered' }).eq('id', message.id)
    // 'sending' too: a report settles a send whose answer never arrived.
    const { data: rows, error } = await (title ? update : update.in('status', ['sending', 'sent'])).select('id')
    if (error) throw new Error(`message update failed: ${error.message}`)
    // A repeated "delivered" changes nothing, so it is not announced again.
    if (!rows?.length) continue
    changed += 1
    await db.from('outbound_messages').update({ status: 'sent', sent_at: new Date().toISOString(), payload: {} }).eq('message_id', message.id).in('status', ['sending', 'queued', 'uncertain'])
    await dispatchWebhookEvent(db, message.conversation.account_id, 'message.status_updated', {
      message_id: message.id,
      conversation_id: message.conversation_id,
      channel: 'email',
      to: message.conversation.contact?.email ?? null,
      status: title ? 'failed' : 'delivered',
      timestamp: new Date().toISOString(),
      error: title ? { title, details: event.reason } : null,
    })
  }
  return changed
}
