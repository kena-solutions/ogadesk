import { describe, expect, it, vi } from 'vitest'

const dispatch = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: dispatch }))

import { applyTransactionalSmsReport, forwardTransactionalEmailEvents, recordTransactionalSend } from './transactional-events'

const SEND = { id: 's1', account_id: 'a1', channel: 'sms', recipient: '+2348012345678', template_id: 't1', provider_id: 'ATXid_1' }

/** A db where transactional_sends answers with `sends`, and an event id can only be inserted once. */
function fakeDb(sends: unknown[]) {
  const seen = new Set<string>()
  const inserted: unknown[] = []
  const db = {
    from(table: string) {
      const chain: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'in', 'lt']) chain[m] = () => chain
      chain.then = (res: (v: unknown) => unknown) => res({ data: sends })
      chain.insert = (row: Record<string, unknown>) => {
        if (table === 'transactional_events') {
          const dup = seen.has(row.event_id as string)
          seen.add(row.event_id as string)
          return Promise.resolve({ error: dup ? { code: '23505' } : null })
        }
        inserted.push(row)
        const r = { select: () => ({ single: async () => ({ data: { id: 'new-id' } }) }) }
        return r
      }
      return chain
    },
  }
  return { db: db as never, inserted }
}

describe('applyTransactionalSmsReport', () => {
  it('passes a delivery report of an API text to the webhooks once', async () => {
    dispatch.mockClear()
    const { db } = fakeDb([SEND])
    const report = { id: 'ATXid_1', status: 'Success', failureReason: null, deliveryTime: '2026-12-29T10:00:00.000Z' }
    expect(await applyTransactionalSmsReport(db, report, '')).toBe(true)
    expect(await applyTransactionalSmsReport(db, report, '')).toBe(true)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith(db, 'a1', 'message.status_updated', { channel: 'sms', message_id: 's1', template_id: 't1', to: '+2348012345678', status: 'delivered', timestamp: '2026-12-29T10:00:00.000Z', error: null })
  })
  it('reports a failure with its reason, and ignores Sent and unknown ids', async () => {
    dispatch.mockClear()
    const { db } = fakeDb([SEND])
    await applyTransactionalSmsReport(db, { id: 'ATXid_1', status: 'Failed', failureReason: 'UserInBlackList' }, 'The number has blocked texts from this sender')
    expect(dispatch).toHaveBeenCalledWith(db, 'a1', 'message.status_updated', expect.objectContaining({ status: 'failed', error: { title: 'The number has blocked texts from this sender', details: 'UserInBlackList' } }))
    dispatch.mockClear()
    expect(await applyTransactionalSmsReport(db, { id: 'ATXid_1', status: 'Sent', failureReason: null }, '')).toBe(false)
    expect(await applyTransactionalSmsReport(fakeDb([]).db, { id: 'other', status: 'Success', failureReason: null }, '')).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()
  })
})

describe('forwardTransactionalEmailEvents', () => {
  const email = { ...SEND, channel: 'email', recipient: 'a@b.test', provider_id: 'pm1' }
  it('passes on delivered and bounced events of API emails, once each', async () => {
    dispatch.mockClear()
    const { db } = fakeDb([email])
    const events = [
      { event_id: 'e1', provider_id: 'pm1', type: 'delivered' },
      { event_id: 'e2', provider_id: 'pm1', type: 'bounce', reason: 'mailbox full' },
      { event_id: 'e3', provider_id: 'unknown', type: 'delivered' },
    ]
    expect(await forwardTransactionalEmailEvents(db, events)).toBe(2)
    expect(await forwardTransactionalEmailEvents(db, events)).toBe(0)
    expect(dispatch).toHaveBeenCalledTimes(2)
    expect(dispatch).toHaveBeenCalledWith(db, 'a1', 'message.status_updated', expect.objectContaining({ channel: 'email', message_id: 's1', to: 'a@b.test', status: 'bounced', error: { title: 'mailbox full', details: 'mailbox full' } }))
  })
})

describe('recordTransactionalSend', () => {
  it('stores the provider id and gives back the id the API returns; no provider id, nothing stored', async () => {
    const { db, inserted } = fakeDb([])
    expect(await recordTransactionalSend(db, { accountId: 'a1', channel: 'sms', providerId: 'ATXid_9', recipient: '+234', templateId: 't1' })).toBe('new-id')
    expect(inserted[0]).toMatchObject({ account_id: 'a1', channel: 'sms', provider_id: 'ATXid_9', recipient: '+234', template_id: 't1' })
    expect(await recordTransactionalSend(db, { accountId: 'a1', channel: 'sms', providerId: null, recipient: '+234', templateId: 't1' })).toBeNull()
  })
})
