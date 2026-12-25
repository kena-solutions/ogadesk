import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'

import { applySmsReport, describeFailure, readReport } from './reports'

describe('readReport', () => {
  it('reads the fields whatever their case, and refuses anything without an id and a status', () => {
    expect(readReport({ id: 'ATX1', status: 'Success' })).toEqual({ id: 'ATX1', status: 'Success', failureReason: null })
    expect(readReport({ ID: 'ATX1', Status: 'Failed', failureReason: 'UserInBlacklist' })).toEqual({ id: 'ATX1', status: 'Failed', failureReason: 'UserInBlacklist' })
    expect(readReport({ status: 'Success' })).toBeNull()
    expect(readReport({ id: 'x'.repeat(200), status: 'Success' })).toBeNull()
  })
})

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
    expect(describeFailure(null, 'Rejected')).toBe('Rejected')
  })
})
