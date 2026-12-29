import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./transactional', () => {
  class TransactionalError extends Error {
    constructor(readonly code: string, message: string, readonly status: number) {
      super(message)
    }
  }
  return { TransactionalError, sendTransactionalEmail: vi.fn(), sendTransactionalSms: vi.fn() }
})

import { sendTransactionalEmail, sendTransactionalSms, TransactionalError } from './transactional'
import { sendTransactionalBulk } from './transactional-bulk'

const db = {} as never
const template = { id: 't1', params: { shop: 'Ada', order: 'shared' } }

beforeEach(() => {
  vi.mocked(sendTransactionalSms).mockReset().mockImplementation(async (_db, _a, input) => ({ channel: 'sms', status: 'sent', to: input.to, message_id: `m${input.to}`, parts: 1, credits: 1 }))
  vi.mocked(sendTransactionalEmail).mockReset()
})

describe('sendTransactionalBulk', () => {
  it('sends to each recipient with their own parameters over the shared ones', async () => {
    const out = await sendTransactionalBulk(db, 'a', { channel: 'sms', template, from: 'ACME', recipients: [{ to: '+1', params: { order: 'A1' } }, { to: '+2', contact_id: 'c' }] })
    expect(out.summary).toEqual({ total: 2, sent: 2 })
    expect(out.results.map((r) => [r.row, r.to])).toEqual([[1, '+1'], [2, '+2']])
    expect(vi.mocked(sendTransactionalSms).mock.calls[0]![2]).toMatchObject({ from: 'ACME', template: { id: 't1', params: { shop: 'Ada', order: 'A1' } } })
    expect(vi.mocked(sendTransactionalSms).mock.calls[1]![2]).toMatchObject({ contactId: 'c', template: { params: { order: 'shared' } } })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('reports each failure on its own row and keeps going', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(sendTransactionalSms)
      .mockRejectedValueOnce(new TransactionalError('no_sms_credits', 'No credits', 402))
      .mockRejectedValueOnce(new Error('secret database detail'))
    const out = await sendTransactionalBulk(db, 'a', { channel: 'sms', template, recipients: [{ to: '+1' }, { to: '+2' }, {}, null, { to: '+5' }] })
    expect(out.summary).toEqual({ total: 5, failed: 4, sent: 1 })
    expect(out.results[0]).toEqual({ row: 1, to: '+1', status: 'failed', code: 'no_sms_credits', error: 'No credits' })
    expect(out.results[1]).toMatchObject({ code: 'internal', error: 'Internal error' })
    expect(out.results[2]).toMatchObject({ code: 'bad_request' })
  })

  it('gives each recipient the same key on a repeat, and a different one from the others', async () => {
    const run = () => sendTransactionalBulk(db, 'a', { channel: 'sms', template, idempotencyKey: 'k1', recipients: [{ to: '+1' }, { to: '+1' }] })
    await run()
    await run()
    const keys = vi.mocked(sendTransactionalSms).mock.calls.map((c) => c[2].idempotencyKey)
    expect(keys[0]).toMatch(/^bulk:[0-9a-f]{64}$/)
    expect(keys[0]).not.toBe(keys[1])
    // Sends run side by side, so compare the two runs without relying on which left first.
    expect(keys.slice(2).sort()).toEqual(keys.slice(0, 2).sort())
  })

  it('counts a repeat as a duplicate, with no charge', async () => {
    vi.mocked(sendTransactionalSms).mockResolvedValue({ channel: 'sms', status: 'sent', to: '+1', parts: 1, credits: 1, duplicate: true })
    const out = await sendTransactionalBulk(db, 'a', { channel: 'sms', template, recipients: [{ to: '+1' }] })
    expect(out.results[0]).toEqual({ row: 1, to: '+1', status: 'duplicate' })
  })
})
