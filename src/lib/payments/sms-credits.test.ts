import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'

import { priceFor } from './checkout'

function db(answers: Record<string, unknown>) {
  const calls: string[] = []
  return {
    calls,
    client: { rpc: async (name: string) => (calls.push(name), { data: answers[name] ?? null, error: null }) } as unknown as SupabaseClient,
  }
}
const quote = { amount: 15, currency: 'USD', baseAmount: 15, baseCurrency: 'USD' }

describe('priceFor credits', () => {
  it('prices SMS credits with the SMS quote, and email credits with the email quote', async () => {
    const sms = db({ sms_credit_quote: quote })
    const r = await priceFor(sms.client, { id: 'sms_credits' }, { accountId: '', interval: 'monthly', smsCredits: 1000 }, { kind: 'x', chargeCurrency: 'USD' }, {})
    expect('error' in r).toBe(false)
    expect(sms.calls).toEqual(['sms_credit_quote'])
    const email = db({ email_credit_quote: quote })
    await priceFor(email.client, { id: 'email_credits' }, { accountId: '', interval: 'monthly', emailCredits: 1000 }, { kind: 'x', chargeCurrency: 'USD' }, {})
    expect(email.calls).toEqual(['email_credit_quote'])
  })
  it('says there is no price when there is no exchange rate', async () => {
    const r = await priceFor(db({}).client, { id: 'sms_credits' }, { accountId: '', interval: 'monthly', smsCredits: 1000 }, { kind: 'x', chargeCurrency: 'KES' }, {})
    expect(r).toEqual({ error: 'no_price' })
  })
})
