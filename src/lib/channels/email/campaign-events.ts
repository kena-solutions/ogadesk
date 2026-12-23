import type { SupabaseClient } from '@supabase/supabase-js'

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
  // 1,000 at a time keeps each statement small.
  for (let i = 0; i < campaign.length; i += 1000) {
    const { data, error } = await db.rpc('apply_campaign_events', { p_events: campaign.slice(i, i + 1000) })
    if (error) throw new Error(`campaign events failed: ${error.message}`)
    changed += Number(data ?? 0)
  }
  if (forReplies.length) changed += await applyDeliveryEvents(db, parseDeliveryEvents(forReplies), client)
  return changed
}
