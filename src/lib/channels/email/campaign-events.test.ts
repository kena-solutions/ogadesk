import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { applyEventMessages, forwardEmailEvents, hitEvents, isCampaignEvent, parseCampaignEvents } from './campaign-events'
import { splitEvents } from './event-queue'

const dispatched = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: dispatched }))
const applied = vi.hoisted(() => vi.fn(async () => 0))
vi.mock('./events', async (orig) => ({ ...(await orig<typeof import('./events')>()), applyDeliveryEvents: applied }))

const R = '11111111-2222-3333-4444-555555555555'
const campaignEvent = (extra: Record<string, unknown> = {}) => ({ event: 'delivered', sg_event_id: 'capsule-1', sg_message_id: 'pm-1', tenant_id: 't', unique_args: { ogadesk_campaign: 'c', ogadesk_recipient: R }, ...extra })

/** A query builder that answers every chain with the rows it was given. */
const chain = (rows: unknown[]) => {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'in', 'eq', 'contains']) q[m] = () => q
  q.then = (ok: (v: unknown) => unknown) => ok({ data: rows, error: null })
  return q
}

describe('campaign event parsing', () => {
  it('recognises campaign events by our unique args', () => {
    expect(isCampaignEvent(campaignEvent())).toBe(true)
    expect(isCampaignEvent({ event: 'delivered', ogadesk_message: R })).toBe(false)
    expect(isCampaignEvent(null)).toBe(false)
  })
  it('keeps the four reported kinds, flags a hard bounce and ignores the rest', () => {
    const out = parseCampaignEvents([
      campaignEvent(),
      campaignEvent({ event: 'bounce', type: 'bounce', sg_event_id: 'e2', reason: '550\nno user' }),
      campaignEvent({ event: 'bounce', type: 'blocked', sg_event_id: 'e3' }),
      campaignEvent({ event: 'processed', sg_event_id: 'e4' }),
      campaignEvent({ event: 'delivered', sg_event_id: '' }),
    ])
    expect(out.map((e) => [e.event_id, e.type, e.hard ?? false])).toEqual([['capsule-1', 'delivered', false], ['e2', 'bounce', true], ['e3', 'bounce', false]])
    expect(out[1]!.reason).toBe('550 no user')
    expect(out[0]).toMatchObject({ recipient_id: R, provider_id: 'pm-1', tenant: 't' })
  })
  it('turns hits into events with their own id', () => {
    expect(hitEvents([{ id: 'x', recipientId: R, kind: 'click', url: 'https://a.test', automatic: true }, { id: 'y', recipientId: 'bad', kind: 'open', automatic: false }]))
      .toEqual([{ event_id: 'hit:x', recipient_id: R, type: 'click', url: 'https://a.test', automatic: true }])
  })
})

describe('splitEvents', () => {
  it('cuts 500 reports into ten queue messages', () => {
    const parts = splitEvents(Array.from({ length: 500 }, (_, i) => ({ i })))
    expect(parts).toHaveLength(10)
    expect('events' in parts[0]! && parts[0].events).toHaveLength(50)
  })
})

describe('applyEventMessages', () => {
  it('sends campaign events to the SQL function and everything else to the reply path', async () => {
    const rpc = vi.fn(async () => ({ data: 2, error: null }))
    const db = { rpc, from: () => chain([]) } as unknown as SupabaseClient
    const reply = { event: 'delivered', ogadesk_message: R }
    const changed = await applyEventMessages(db, [{ events: [campaignEvent(), reply] }, { hits: [{ id: 'h', recipientId: R, kind: 'open', automatic: false }] }])
    expect(rpc).toHaveBeenCalledTimes(1)
    const [name, args] = rpc.mock.calls[0] as unknown as [string, { p_events: { event_id: string }[] }]
    expect(name).toBe('apply_campaign_events')
    expect(args.p_events.map((e) => e.event_id)).toEqual(['capsule-1', 'hit:h'])
    expect(applied).toHaveBeenCalledWith(db, [expect.objectContaining({ ref: R })], null)
    expect(changed).toBe(2)
  })
  it('throws when the database refuses, so the queue tries the batch again', async () => {
    const db = { rpc: async () => ({ data: null, error: { message: 'down' } }), from: () => chain([]) } as unknown as SupabaseClient
    await expect(applyEventMessages(db, [{ events: [campaignEvent()] }])).rejects.toThrow('down')
  })
})

describe('forwardEmailEvents', () => {
  const row = (type: string, extra: Record<string, unknown> = {}) => ({ account_id: 'a1', campaign_id: 'c', recipient_id: R, type, url: null, reason: null, automatic: false, created_at: '2026-12-28T10:00:00Z', event_id: type, ...extra })
  const dbWith = (events: unknown[], listening: boolean) => ({
    from: (t: string) => chain(t === 'campaign_events' ? events : t === 'webhook_endpoints' ? (listening ? [{ account_id: 'a1' }] : []) : [{ id: R, contact_id: 'ct', contacts: { email: 'a@b.test' } }]),
  }) as unknown as SupabaseClient

  it('sends delivered, bounce and click events with the address and a readable status', async () => {
    dispatched.mockClear()
    await forwardEmailEvents(dbWith([row('delivered'), row('bounce', { reason: 'no user' }), row('click', { url: 'https://x.test' })], true), ['delivered', 'bounce', 'click'])
    expect(dispatched.mock.calls.map((c) => (c as unknown as [unknown, string, string, { status: string }])[3].status)).toEqual(['delivered', 'bounced', 'clicked'])
    expect(dispatched.mock.calls[0]).toEqual([expect.anything(), 'a1', 'message.status_updated', expect.objectContaining({ channel: 'email', to: 'a@b.test', contact_id: 'ct', error: null })])
  })
  it('skips opens and clicks made by scanners, and workspaces with no webhook', async () => {
    dispatched.mockClear()
    await forwardEmailEvents(dbWith([row('open', { automatic: true }), row('click', { automatic: true })], true), ['open', 'click'])
    await forwardEmailEvents(dbWith([row('delivered')], false), ['delivered'])
    expect(dispatched).not.toHaveBeenCalled()
  })
})
