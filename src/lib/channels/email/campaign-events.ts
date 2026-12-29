import type { SupabaseClient } from '@supabase/supabase-js'

import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'

import { forwardTransactionalEmailEvents } from '@/lib/templates/transactional-events'

import { applyDeliveryEvents, parseDeliveryEvents } from './events'
import type { PostShibaClient } from './postshiba'

// Delivery reports and tracking hits for campaigns. They arrive in batches from the events queue
// (see event-queue.ts) and are applied by one SQL function, so a big campaign's reports cost a handful
// of statements instead of one per event.

const CAMPAIGN_TYPES = ['delivered', 'bounce', 'dropped', 'spamreport'] as const
const MAX_BATCH_EVENTS = 5000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** One element of the SQL function's input. */
export interface CampaignEvent {
  event_id: string
  recipient_id?: string
  provider_id?: string
  tenant?: string
  type: string
  url?: string
  reason?: string
  automatic?: boolean
  hard?: boolean
}

/** A tracking hit from our own link or pixel. */
export interface Hit {
  id: string
  recipientId: string
  kind: 'open' | 'click'
  url?: string
  automatic: boolean
}

/** What goes on the events queue: PostShiba's raw reports, or our own hits. */
export type EventMessage = { events: unknown[] } | { hits: Hit[] }

const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 300)

function uniqueArgs(raw: Record<string, unknown>): Record<string, unknown> {
  return raw.unique_args && typeof raw.unique_args === 'object' ? (raw.unique_args as Record<string, unknown>) : {}
}

/** An event about a campaign email carries our campaign/recipient ids in its unique args (or copied on it). */
export const isCampaignEvent = (raw: unknown): boolean => {
  if (!raw || typeof raw !== 'object') return false
  const e = raw as Record<string, unknown>
  return Boolean(str(e.ogadesk_campaign) || str(uniqueArgs(e).ogadesk_campaign))
}

export function parseCampaignEvents(raw: unknown[]): CampaignEvent[] {
  return raw.flatMap((item): CampaignEvent[] => {
    if (!item || typeof item !== 'object') return []
    const e = item as Record<string, unknown>
    const type = CAMPAIGN_TYPES.find((t) => t === e.event)
    const eventId = str(e.sg_event_id)
    if (!type || !eventId) return []
    const recipient = str(e.ogadesk_recipient || uniqueArgs(e).ogadesk_recipient)
    return [{
      event_id: eventId,
      ...(UUID.test(recipient) ? { recipient_id: recipient } : {}),
      ...(str(e.sg_message_id) ? { provider_id: str(e.sg_message_id) } : {}),
      ...(str(e.tenant_id) ? { tenant: str(e.tenant_id) } : {}),
      type,
      reason: clean(str(e.reason) || str(e.response)) || undefined,
      hard: type === 'bounce' && e.type === 'bounce',
    }]
  })
}

export function hitEvents(hits: Hit[]): CampaignEvent[] {
  return hits.filter((h) => UUID.test(h.recipientId)).map((h) => ({ event_id: `hit:${h.id}`, recipient_id: h.recipientId, type: h.kind, url: h.url?.slice(0, 2000), automatic: h.automatic }))
}

/** Applies a batch of queue messages. Safe to run twice on the same batch. Returns how many events changed something. */
export async function applyEventMessages(db: SupabaseClient, messages: EventMessage[], client: PostShibaClient | null = null): Promise<number> {
  const raw = messages.flatMap((m) => ('events' in m && Array.isArray(m.events) ? m.events : [])).slice(0, MAX_BATCH_EVENTS)
  const hits = messages.flatMap((m) => ('hits' in m && Array.isArray(m.hits) ? m.hits : []))
  const forCampaigns = raw.filter(isCampaignEvent)
  const forReplies = raw.filter((e) => !isCampaignEvent(e))

  const campaign = [...parseCampaignEvents(forCampaigns), ...hitEvents(hits)]
  let changed = 0
  const ids = campaign.map((e) => e.event_id)
  const before = await knownEventIds(db, ids)
  // 1,000 at a time keeps each statement small.
  for (let i = 0; i < campaign.length; i += 1000) {
    const { data, error } = await db.rpc('apply_campaign_events', { p_events: campaign.slice(i, i + 1000) })
    if (error) throw new Error(`campaign events failed: ${error.message}`)
    changed += Number(data ?? 0)
  }
  // Webhooks only hear about events this batch recorded for the first time; never allowed to fail the batch.
  if (changed > 0) await forwardEmailEvents(db, ids.filter((id) => !before.has(id))).catch((err) => console.error('[email events] webhook forward failed:', err instanceof Error ? err.message : err))
  // Reports about emails sent through the API go to the workspace's webhooks (the rest are replies' delivery states).
  if (forReplies.length) await forwardTransactionalEmailEvents(db, parseCampaignEvents(forReplies)).catch((err) => console.error('[email events] api send webhook failed:', err instanceof Error ? err.message : err))
  if (forReplies.length) changed += await applyDeliveryEvents(db, parseDeliveryEvents(forReplies), client)
  return changed
}

async function knownEventIds(db: SupabaseClient, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (let i = 0; i < ids.length; i += 500) {
    const { data } = await db.from('campaign_events').select('event_id').in('event_id', ids.slice(i, i + 500))
    for (const r of (data ?? []) as { event_id: string }[]) out.add(r.event_id)
  }
  return out
}

const FORWARD_STATUS: Record<string, string> = { delivered: 'delivered', open: 'opened', click: 'clicked', bounce: 'bounced', failed: 'failed', complaint: 'complained' }
const MAX_FORWARD = 500

/** Sends what a batch of email reports changed to the workspace's webhooks (message.status_updated, channel email). */
export async function forwardEmailEvents(db: SupabaseClient, eventIds: string[]): Promise<void> {
  const ids = eventIds.slice(0, MAX_FORWARD)
  if (!ids.length) return
  const { data } = await db.from('campaign_events')
    .select('account_id, campaign_id, recipient_id, type, url, reason, automatic, created_at, event_id').in('event_id', ids).eq('channel', 'email')
  const rows = ((data ?? []) as { account_id: string; campaign_id: string; recipient_id: string; type: string; url: string | null; reason: string | null; automatic: boolean; created_at: string; event_id: string }[])
    // A mail program that opens or clicks every link by itself says nothing about the person.
    .filter((e) => FORWARD_STATUS[e.type] && !(e.automatic && (e.type === 'open' || e.type === 'click')))
  if (!rows.length) return

  const accounts = [...new Set(rows.map((r) => r.account_id))]
  const { data: subs } = await db.from('webhook_endpoints').select('account_id').in('account_id', accounts).eq('is_active', true).contains('events', ['message.status_updated'])
  const listening = new Set(((subs ?? []) as { account_id: string }[]).map((s) => s.account_id))
  const wanted = rows.filter((r) => listening.has(r.account_id))
  if (!wanted.length) return

  const { data: recips } = await db.from('campaign_recipients').select('id, contact_id, contacts(email)').in('id', [...new Set(wanted.map((r) => r.recipient_id))])
  const who = new Map(((recips ?? []) as { id: string; contact_id: string; contacts?: { email?: string | null } | { email?: string | null }[] | null }[])
    .map((r) => [r.id, { contactId: r.contact_id, email: (Array.isArray(r.contacts) ? r.contacts[0] : r.contacts)?.email ?? null }]))
  for (const e of wanted) {
    const p = who.get(e.recipient_id)
    await dispatchWebhookEvent(db, e.account_id, 'message.status_updated', {
      channel: 'email', campaign_id: e.campaign_id, recipient_id: e.recipient_id, contact_id: p?.contactId ?? null, to: p?.email ?? null,
      status: FORWARD_STATUS[e.type], timestamp: e.created_at, url: e.type === 'click' ? e.url : undefined,
      error: e.type === 'delivered' || e.type === 'open' || e.type === 'click' ? null : { title: e.reason ?? FORWARD_STATUS[e.type], details: e.reason },
    })
  }
}
