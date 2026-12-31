import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ rpc: h.rpc }) }))
vi.mock('./access', () => ({ smsOffered: async () => true }))

import { countryNames, smsPublicOffer } from './public-offer'

const offer = { countries: ['NG'], minCreditsPerPart: 1, usdPer1000: 10, freeOnSignup: 10 }
const quotes: Record<string, unknown> = {
  NGN: { amount: 6800, currency: 'NGN', baseCurrency: 'NGN' },
  GBP: { amount: 8, currency: 'GBP', baseCurrency: 'USD' },
  USD: { amount: 10, currency: 'USD', baseCurrency: 'USD' },
}

beforeEach(() => {
  h.rpc.mockReset().mockImplementation(async (fn: string, args?: { p_currency: string }) => ({ data: fn === 'sms_public_offer' ? offer : (quotes[args!.p_currency] ?? null) }))
})

describe('smsPublicOffer', () => {
  it("shows the country's own price in its currency, not the converted default", async () => {
    expect((await smsPublicOffer('NGN'))?.price).toEqual({ amount: 6.8, currency: 'NGN', converted: false })
  })
  it('marks a converted default price', async () => {
    expect((await smsPublicOffer('GBP'))?.price).toEqual({ amount: 0.008, currency: 'GBP', converted: true })
  })
  it('falls back to US dollars when the currency has no exchange rate', async () => {
    expect((await smsPublicOffer('XYZ'))?.price).toEqual({ amount: 0.01, currency: 'USD', converted: false })
  })
})

describe('countryNames', () => {
  it('names the countries in the reader’s language', () => {
    expect(countryNames(['NG'], 'en')).toBe('Nigeria')
    expect(countryNames(['NG', 'KE'], 'en')).toBe('Nigeria and Kenya')
    expect(countryNames(['NG'], 'xx-invalid-locale-zz')).toBe('NG') // an unknown language falls back, never throws
  })
})
