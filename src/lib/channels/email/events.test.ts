import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { applyDeliveryEvents, parseDeliveryEvents } from './events'

const webhook = vi.hoisted(() => vi.fn())
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: webhook }))

const ID = '11111111-2222-3333-4444-555555555555'

function fakeDb(tenant = 'ten-1') {
  const updates: { patch: Record<string, unknown>; filters: [string, unknown][] }[] = []
  const db = {
    from: (table: string) => {
      const filters: [string, unknown][] = []
      let patch: Record<string, unknown> | null = null
      const q: Record<string, unknown> = {
        select: () => q,
        like: () => q,
        eq: (k: string, v: unknown) => (filters.push([k, v]), q),
        is: () => q,
        in: (k: string, v: unknown) => (filters.push([k, v]), q),
        update: (p: Record<string, unknown>) => ((patch = p), q),
        maybeSingle: async () => ({ data: table === 'messages' ? { id: ID, conversation: { account_id: 'acc' } } : { postshiba_tenant_id: tenant } }),
        then: (resolve: (v: unknown) => void) => {
          updates.push({ patch: patch!, filters })
          resolve({ data: [{ id: ID }], error: null })
        },
      }
      return q
    },
  }
  return { db: db as unknown as SupabaseClient, updates }
}

describe('parseDeliveryEvents', () => {
  it('keeps the events it acts on, with our id from the echoed arguments', () => {
    const events = parseDeliveryEvents([
      { event: 'bounce', ogadesk_message: ID, tenant_id: 'ten-1', reason: '550\r\nno such user' },
      { event: 'delivered', sg_message_id: 'abc', ogadesk_message: 'not-a-uuid' },
      { event: 'open' },
    ])
    expect(events).toEqual([
      { type: 'bounce', ref: ID, providerId: null, tenantId: 'ten-1', reason: '550 no such user', eventId: null, marker: null },
      { type: 'delivered', ref: null, providerId: 'abc', tenantId: null, reason: null, eventId: null, marker: null },
    ])
    expect(parseDeliveryEvents({ event: 'bounce' })).toEqual([])
  })
})

describe('applyDeliveryEvents', () => {
  it('opts the contact out on a hard bounce or a spam report, not on a soft bounce', async () => {
    const optOuts = async (event: Record<string, unknown>) => {
      const { db, updates } = fakeDb()
      await applyDeliveryEvents(db, parseDeliveryEvents([{ ogadesk_message: ID, ...event }]))
      return updates.filter((u) => u.patch?.email_unsubscribed_at).length
    }
    expect(await optOuts({ event: 'bounce', type: 'bounce' })).toBe(1)
    expect(await optOuts({ event: 'spamreport' })).toBe(1)
    expect(await optOuts({ event: 'bounce', type: 'blocked' })).toBe(0)
  })

  it('fails a bounced reply and only promotes a sent one to delivered', async () => {
    const { db, updates } = fakeDb()
    await applyDeliveryEvents(db, parseDeliveryEvents([{ event: 'bounce', ogadesk_message: ID, tenant_id: 'ten-1' }, { event: 'delivered', ogadesk_message: ID }]))
    expect(updates[0]!.patch).toMatchObject({ status: 'failed', error_title: 'The email bounced' })
    // Each message change also settles its queue row.
    const delivered = updates.find((u) => u.patch.status === 'delivered')!
    expect(delivered.filters).toContainEqual(['status', ['sending', 'sent']])
    expect(webhook).toHaveBeenCalledWith(db, 'acc', 'message.status_updated', expect.objectContaining({ channel: 'email', status: 'failed' }))
  })

  it("ignores a report carrying another workspace's tenant", async () => {
    const { db, updates } = fakeDb('ten-2')
    expect(await applyDeliveryEvents(db, parseDeliveryEvents([{ event: 'bounce', ogadesk_message: ID, tenant_id: 'ten-1' }]))).toBe(0)
    expect(updates).toEqual([])
  })
})
