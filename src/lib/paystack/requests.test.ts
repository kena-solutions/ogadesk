import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (s: string) => s }))
const patches: { id: string; values: Record<string, unknown>; onlyIfStatus?: string }[] = []
const events: unknown[] = []
const contactWrites: Record<string, unknown>[] = []
let rowStatus = 'Pending'
vi.mock('@/lib/integrations/activity', () => ({
  addEventLine: async (...a: unknown[]) => { events.push(a) },
  contactBrief: async () => ({ name: 'Ada', phone: '+234' }),
  contactOfConversation: async () => null,
  setContactFields: async (_d: unknown, _a: string, _c: string | null, f: Record<string, unknown>) => { contactWrites.push(f) },
}))
vi.mock('@/lib/integrations/records', () => ({
  str: (v: unknown) => (typeof v === 'string' && v ? v : null),
  num: (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0),
  insertRow: async () => null,
  findRow: async () => null,
  listActive: async () => [],
  listWhere: async () => [{ data: { amount: 15000 } }, { data: { amount: 5000 } }],
  // Compare-and-swap on status like the real thing: only the first caller who expects the current status wins.
  patchRow: async (_d: unknown, _a: string, _t: string, id: string, values: Record<string, unknown>, opts: { onlyIfStatus?: string } = {}) => {
    if (opts.onlyIfStatus !== undefined) {
      if (rowStatus !== opts.onlyIfStatus) return false
      rowStatus = String(values.status)
    }
    patches.push({ id, values, ...opts })
    return true
  },
}))
import { markPaymentResult, paymentOf, pollEveryMs, verdictOf, type PaymentRow } from './requests'

const row: PaymentRow = { id: 'p1', account_id: 'a1', integration_id: 'i1', conversation_id: 'c1', contact_id: 'k1', reference: 'ogd_abc', amount: 15000, currency: 'NGN', description: 'Consultation', status: 'pending', created_at: '2026-12-01T10:00:00Z', checked_at: null }
const db = {} as SupabaseClient

describe('payment verdicts', () => {
  it('maps Paystack statuses, keeping everything unfinished pending', () => {
    expect(verdictOf({ status: 'success' })).toBe('paid')
    expect(verdictOf({ status: 'failed' })).toBe('failed')
    expect(verdictOf({ status: 'reversed' })).toBe('failed')
    for (const s of ['abandoned', 'ongoing', 'pending', 'queued', '']) expect(verdictOf({ status: s })).toBe('pending')
  })
  it('polls new links every run, then less and less often', () => {
    expect(pollEveryMs(10 * 60_000)).toBe(0)
    expect(pollEveryMs(5 * 3_600_000)).toBe(30 * 60_000)
    expect(pollEveryMs(3 * 24 * 3_600_000)).toBe(3 * 3_600_000)
  })
})

describe('paymentOf', () => {
  const base = { id: 'r1', account_id: 'a1', table_id: 't1', label: 'ogd_1', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' }
  it('reads a Payments row', () => {
    expect(paymentOf({ ...base, data: { integration_id: 'i1', amount: 1500, currency: 'NGN', status: 'Paid', contact_id: 'k1' } })).toMatchObject({ reference: 'ogd_1', integration_id: 'i1', amount: 1500, status: 'paid', contact_id: 'k1' })
  })
  it('skips a row whose bookkeeping a customer emptied, instead of guessing', () => {
    expect(paymentOf({ ...base, data: { amount: 1500 } })).toBeNull()
    expect(paymentOf({ ...base, label: '', data: { integration_id: 'i1' } })).toBeNull()
  })
})

describe('markPaymentResult', () => {
  it('records a payment once, even when polling and the webhook both report it', async () => {
    patches.length = 0
    events.length = 0
    contactWrites.length = 0
    rowStatus = 'Pending'
    const t = { paidAt: '2026-12-01T10:05:00Z', channel: 'card', gatewayResponse: 'Successful' }
    expect(await markPaymentResult(db, row, 'paid', t)).toBe(true)
    expect(await markPaymentResult(db, row, 'paid', t)).toBe(false)
    expect(patches).toHaveLength(1)
    expect(patches[0]).toMatchObject({ onlyIfStatus: 'Pending', values: { status: 'Paid', channel: 'card' } })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ 2: 'payment_received' })
    expect(contactWrites[0]).toMatchObject({ total_paid: 20000, last_payment_status: 'Paid' })
  })
  it('ignores a request that is already final or a still-pending verdict', async () => {
    expect(await markPaymentResult(db, { ...row, status: 'paid' }, 'paid', { paidAt: null, channel: null, gatewayResponse: null })).toBe(false)
    expect(await markPaymentResult(db, row, 'pending', { paidAt: null, channel: null, gatewayResponse: null })).toBe(false)
  })
})
