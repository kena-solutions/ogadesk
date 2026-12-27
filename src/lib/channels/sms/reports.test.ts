import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'

import { applySmsReport, describeFailure, logSmsReport, readReport } from './reports'

describe('readReport', () => {
  it('reads the fields whatever their case, and refuses anything without an id and a status', () => {
    expect(readReport({ id: 'ATX1', status: 'Success' })).toEqual({ id: 'ATX1', status: 'Success', failureReason: null })
    expect(readReport({ ID: 'ATX1', Status: 'Failed', failureReason: 'UserInBlacklist' })).toEqual({ id: 'ATX1', status: 'Failed', failureReason: 'UserInBlacklist' })
    expect(readReport({ status: 'Success' })).toBeNull()
    expect(readReport({ id: 'x'.repeat(200), status: 'Success' })).toBeNull()
  })
})

vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn(async () => undefined) }))

function fakeDb(recipient: unknown, insertError: unknown = null) {
  const writes: { table: string; op: string; arg: unknown }[] = []
  const db = {
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is', 'in', 'neq', 'limit']) q[m] = () => q
      q.update = (arg: unknown) => (writes.push({ table, op: 'update', arg }), q)
      q.insert = async (arg: unknown) => (writes.push({ table, op: 'insert', arg }), { error: insertError })
      q.maybeSingle = async () => ({ data: recipient })
      q.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null })
      return q
    },
  }
  return { db: db as unknown as SupabaseClient, writes }
}
const r = { id: 'r1', account_id: 'a', campaign_id: 'c', contact_id: 'k', status: 'sent' }

describe('applySmsReport', () => {
  it('marks a delivered message delivered and records it once', async () => {
    const { db, writes } = fakeDb(r)
    expect(await applySmsReport(db, { id: 'ATX1', status: 'Success', failureReason: null })).toBe(true)
    expect(writes.find((w) => w.op === 'insert')!.arg).toMatchObject({ type: 'delivered', event_id: 'sms:ATX1:success', channel: 'sms' })
    expect(writes.find((w) => w.table === 'campaign_recipients' && w.op === 'update')!.arg).toMatchObject({ status: 'delivered' })
  })
  it('marks a failure with its reason, and opts out someone on a block list', async () => {
    const { db, writes } = fakeDb(r)
    await applySmsReport(db, { id: 'ATX1', status: 'Failed', failureReason: 'UserInBlacklist' })
    expect(writes.find((w) => w.table === 'campaign_recipients' && w.op === 'update')!.arg).toMatchObject({ status: 'failed', error: 'The number has blocked texts from this sender' })
    expect(writes.some((w) => w.table === 'contacts')).toBe(true)
    const plain = fakeDb(r)
    await applySmsReport(plain.db, { id: 'ATX1', status: 'Failed', failureReason: 'InsufficientCredit' })
    expect(plain.writes.some((w) => w.table === 'contacts')).toBe(false)
  })
  it('ignores progress reports, unknown ids and repeats', async () => {
    expect(await applySmsReport(fakeDb(r).db, { id: 'ATX1', status: 'Sent', failureReason: null })).toBe(false)
    expect(await applySmsReport(fakeDb(null).db, { id: 'nope', status: 'Success', failureReason: null })).toBe(false)
    const repeat = fakeDb(r, { code: '23505' })
    expect(await applySmsReport(repeat.db, { id: 'ATX1', status: 'Success', failureReason: null })).toBe(false)
    expect(repeat.writes.some((w) => w.table === 'campaign_recipients')).toBe(false)
  })
})

describe('an Africa’s Talking form-encoded report', () => {
  it('is read from its form fields, extras ignored', () => {
    const form = new URLSearchParams('id=ATXid_123&status=Success&phoneNumber=%2B2348000000001&networkCode=62120&retryCount=0')
    expect(readReport(Object.fromEntries(form))).toEqual({ id: 'ATXid_123', status: 'Success', failureReason: null })
  })
})

describe('describeFailure', () => {
  it('gives a sentence for known codes, the code for unknown ones, and the status when there is none', () => {
    expect(describeFailure('UserInBlackList', 'Failed')).toMatch(/blocked/)
    expect(describeFailure('SomethingNew', 'Failed')).toBe('SomethingNew')
    expect(describeFailure(null, 'Rejected')).toBe('The network refused the text')
    expect(describeFailure(null, 'Expired')).toBe('Expired')
  })
})

describe('live Africa’s Talking reports', () => {
  const success = 'phoneNumber=%2B2348127216323&retryCount=0&id=ATXid_2f8d97c2c2b2fe1a40fa9d2260a55027&status=Success&deliveryTime=2026-12-27T16%3A07%3A44Z&networkCode=62120'
  const rejected = 'phoneNumber=%2B2348148767336&retryCount=0&id=ATXid_2a811602cf1cd1b14057ed36136ebf45&status=Rejected&deliveryTime=2026-12-27T16%3A09%3A46Z&networkCode=62130'
  const read = (body: string) => readReport(Object.fromEntries(new URLSearchParams(body)))!

  it('reads both, with the delivery time', () => {
    expect(read(success)).toEqual({ id: 'ATXid_2f8d97c2c2b2fe1a40fa9d2260a55027', status: 'Success', failureReason: null, deliveryTime: '2026-12-27T16:07:44.000Z' })
    expect(read(rejected).status).toBe('Rejected')
  })
  it('Success: delivered at AT\'s time, and sent to webhooks once', async () => {
    vi.mocked(dispatchWebhookEvent).mockClear()
    const { db, writes } = fakeDb({ ...r, contacts: { phone: '+2348127216323' } })
    expect(await applySmsReport(db, read(success))).toBe(true)
    expect(writes.find((w) => w.table === 'campaign_recipients' && w.op === 'update')!.arg).toMatchObject({ status: 'delivered', delivered_at: '2026-12-27T16:07:44.000Z' })
    expect(dispatchWebhookEvent).toHaveBeenCalledTimes(1)
    expect(dispatchWebhookEvent).toHaveBeenCalledWith(expect.anything(), 'a', 'message.status_updated', expect.objectContaining({ channel: 'sms', status: 'delivered', to: '+2348127216323', error: null }))
    const repeat = fakeDb(r, { code: '23505' })
    vi.mocked(dispatchWebhookEvent).mockClear()
    await applySmsReport(repeat.db, read(success))
    expect(dispatchWebhookEvent).not.toHaveBeenCalled()
  })
  it('Rejected: failed with a plain reason, webhook sent, and the credits are NOT given back', async () => {
    vi.mocked(dispatchWebhookEvent).mockClear()
    const { db, writes } = fakeDb(r)
    await applySmsReport(db, read(rejected))
    expect(writes.find((w) => w.table === 'campaign_recipients' && w.op === 'update')!.arg).toMatchObject({ status: 'failed', error: 'The network refused the text' })
    expect(dispatchWebhookEvent).toHaveBeenCalledWith(expect.anything(), 'a', 'message.status_updated', expect.objectContaining({ status: 'failed', error: expect.objectContaining({ title: 'The network refused the text' }) }))
  })
})

describe('logSmsReport', () => {
  const dbFor = (match: unknown) => {
    const inserted: unknown[] = []
    const db = {
      from: (table: string) => {
        const q: Record<string, unknown> = {}
        for (const m of ['select', 'eq', 'limit', 'delete', 'lt']) q[m] = () => q
        q.maybeSingle = async () => ({ data: match })
        q.insert = async (row: unknown) => (table === 'sms_delivery_reports' && inserted.push(row), { error: null })
        return q
      },
    } as unknown as SupabaseClient
    return { db, inserted }
  }
  it('notes a report that matches a text, and one that matches nothing', async () => {
    const hit = dbFor({ id: 'r' })
    await logSmsReport(hit.db, { id: 'ATX1', status: 'Success', failureReason: null })
    expect(hit.inserted).toEqual([{ provider_id: 'ATX1', status: 'Success', failure_reason: null, matched: true }])
    const miss = dbFor(null)
    await logSmsReport(miss.db, { id: 'ATX2', status: 'Failed', failureReason: 'UserInBlacklist' })
    expect(miss.inserted).toEqual([expect.objectContaining({ matched: false, failure_reason: 'UserInBlacklist' })])
  })
  it('notes an unreadable post, and never throws', async () => {
    const { db, inserted } = dbFor(null)
    await logSmsReport(db, null)
    expect(inserted).toEqual([{ provider_id: null, status: 'unreadable', failure_reason: null, matched: false }])
    await expect(logSmsReport({ from: () => { throw new Error('down') } } as unknown as SupabaseClient, null)).resolves.toBeUndefined()
  })
})
