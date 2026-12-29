import { describe, expect, it, vi } from 'vitest'

import { FakeDb } from '@/test-utils/fake-db'
import { paystackDriver } from '@/lib/payments/drivers/paystack'
import { accountFormat, parsePayoutDetails } from './fields'
import { payoutProvider, PayoutError } from './provider'
import { preparePayoutDetails } from './save'

vi.mock('@/lib/payments/secrets', () => ({ decryptSecretsObject: async () => ({ secret_key: 'sk_live_x' }) }))

const paystack = payoutProvider('paystack')!
const ctx = (fetcher: typeof fetch) => ({ config: { merchant_country: 'NG' }, secrets: { secret_key: 'sk_x' }, fetch: fetcher })
const json = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as unknown as typeof fetch

describe('account fields by country', () => {
  it('asks for what each country uses', () => {
    expect(accountFormat('NG').extra).toEqual([])
    expect(accountFormat('US').extra.map((f) => f.key)).toEqual(['routing_number'])
    expect(accountFormat('GB').extra.map((f) => f.key)).toEqual(['sort_code'])
    expect(accountFormat('DE').numberLabel).toBe('iban')
    expect(accountFormat('TZ').extra.map((f) => f.key)).toEqual(['swift'])
  })
  it('validates and cleans, and never takes "verified" from the browser', () => {
    const base = { bank_name: 'B', account_name: 'Ada' }
    expect(parsePayoutDetails({ ...base, country: 'NG', account_number: '123' })).toEqual({ ok: false, error: 'number' })
    expect(parsePayoutDetails({ ...base, country: 'US', account_number: '12345678' })).toEqual({ ok: false, error: 'routing_number' })
    expect(parsePayoutDetails({ ...base, country: 'GB', account_number: '12345678', sort_code: '12-34-56', verified: true }))
      .toEqual({ ok: true, value: { ...base, country: 'GB', account_number: '12345678', sort_code: '123456' } })
    expect(parsePayoutDetails({ country: 'DE', ...base, account_number: 'de89 3704 0044 0532 0130 00' })).toMatchObject({ ok: true, value: { account_number: 'DE89370400440532013000' } })
    expect(parsePayoutDetails({})).toMatchObject({ ok: true })
  })
})

describe('Paystack payouts', () => {
  it('serves only the account country, with name checks where Paystack has them', () => {
    expect(paystack.support({ merchant_country: 'NG' })).toEqual({ country: 'NG', currency: 'NGN', verify: true })
    expect(paystack.support({ merchant_country: 'KE' })).toEqual({ country: 'KE', currency: 'KES', verify: false })
    expect(paystack.support({ merchant_country: 'CI' })).toBeNull()
  })
  it('tells a definite "no" from an unclear answer', async () => {
    const input = { bankCode: '058', accountNumber: '0123456789' }
    await expect(paystack.resolveAccount(ctx(json({ status: false, message: 'Could not resolve' }, 422)), input)).rejects.toMatchObject({ outcome: 'rejected' })
    await expect(paystack.resolveAccount(ctx(json({ status: false }, 500)), input)).rejects.toMatchObject({ outcome: 'unknown' })
    const offline = (async () => { throw new Error('offline') }) as unknown as typeof fetch
    await expect(paystack.resolveAccount(ctx(offline), input)).rejects.toBeInstanceOf(PayoutError)
  })
  it('reads transfer webhooks', async () => {
    const body = JSON.stringify({ event: 'transfer.reversed', data: { reference: 'po_1', amount: 100000, currency: 'NGN' } })
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('sk_x'), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
    const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('')
    const event = await paystackDriver.parseWebhook!({ instanceId: 'i', mode: 'live', config: {}, secrets: { secret_key: 'sk_x' }, fetch }, body, new Headers({ 'x-paystack-signature': sig }))
    expect(event).toMatchObject({ type: 'transfer.updated', reference: 'po_1', status: 'reversed', amount: 1000, currency: 'NGN' })
  })
})

describe('saving payout details', () => {
  const db = (rows: unknown[]) => new FakeDb({ rpc: { payout_instances: () => rows } }, {}) as never
  const instance = { id: 'i1', kind: 'paystack', config: { merchant_country: 'NG' }, secrets: 'x' }
  const typed = { country: 'NG', bank_code: '058', bank_name: 'typed', account_name: 'Somebody Else', account_number: '0123456789' }
  const stub = (resolve: Response) =>
    vi.stubGlobal('fetch', async (url: string) =>
      url.includes('/bank/resolve') ? resolve.clone() : Response.json({ status: true, data: [{ code: '058', name: 'GTBank', type: 'nuban' }] }))

  it('takes the bank and the account name from the provider, not the browser', async () => {
    stub(Response.json({ status: true, data: { account_name: 'ADA OBI' } }))
    const r = await preparePayoutDetails(db([instance]), typed)
    expect(r).toMatchObject({ ok: true, details: { account_name: 'ADA OBI', bank_name: 'GTBank', bank_type: 'nuban', currency: 'NGN', verified: true } })
    vi.unstubAllGlobals()
  })
  it('does not save when the account cannot be found or checked', async () => {
    stub(Response.json({ status: false, message: 'no' }, { status: 422 }))
    expect(await preparePayoutDetails(db([instance]), typed)).toEqual({ ok: false, status: 400, error: 'account' })
    stub(Response.json({ status: false }, { status: 500 }))
    expect(await preparePayoutDetails(db([instance]), typed)).toEqual({ ok: false, status: 503, error: 'unavailable' })
    vi.unstubAllGlobals()
  })
  it('saves as not verified where no provider serves the country', async () => {
    const r = await preparePayoutDetails(db([instance]), { country: 'DE', bank_name: 'N26', account_name: 'Ada', account_number: 'DE89370400440532013000' })
    expect(r).toMatchObject({ ok: true, details: { verified: false, currency: 'EUR' } })
    expect(await preparePayoutDetails(db([]), { bank_name: '', account_name: '', account_number: '' })).toEqual({ ok: true, details: {} })
  })
})
