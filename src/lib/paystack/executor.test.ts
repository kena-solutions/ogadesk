import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const recorded: unknown[] = []
vi.mock('@/lib/paystack/requests', () => ({ recordPaymentRequest: async (...a: unknown[]) => { recorded.push(a) } }))
import { runPaystackTool } from '@/lib/ai/tools/executors/paystack'

const json = (body: unknown) => new Response(JSON.stringify({ status: true, data: body }), { status: 200 })
function fetcher() {
  const calls: { path: string; body: Record<string, unknown> }[] = []
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace('https://api.paystack.co', '')
    calls.push({ path, body: JSON.parse(String(init?.body ?? '{}')) })
    if (path === '/transaction/initialize') return json({ authorization_url: 'https://checkout.paystack.com/abc', reference: 'ref_from_paystack' })
    if (path === '/page') return json({ slug: 'xyz' })
    return json({})
  }) as unknown as typeof fetch
  return { f, calls }
}
const rec = { db: {} as SupabaseClient, integrationId: 'i1', ctx: { accountId: 'a1', source: 'staff' as const, conversationId: 'c1' } }
const cfg = { currency: 'NGN', business_name: 'Shop' }

describe('create_payment_link', () => {
  it('with the customer\'s email starts a transaction: checkout opens straight away, with their details, and the reference is stored', async () => {
    recorded.length = 0
    const { f, calls } = fetcher()
    const r = await runPaystackTool('sk_test_1', cfg, 'create_payment_link', { amount: 15000, description: 'Consultation', customer_email: 'ada@x.com', customer_name: 'Ada', customer_phone: '+2348000000000' }, f, rec)
    expect(r.isError).toBe(false)
    expect(calls[0]!.path).toBe('/transaction/initialize')
    expect(calls[0]!.body).toMatchObject({ email: 'ada@x.com', amount: 1_500_000, currency: 'NGN' })
    expect(String(calls[0]!.body.reference)).toMatch(/^ogd_[a-f0-9]{20}$/)
    const fields = (calls[0]!.body.metadata as { custom_fields: { variable_name: string; value: string }[] }).custom_fields
    expect(fields.map((x) => x.variable_name)).toEqual(['customer_name', 'customer_phone', 'description'])
    expect(r.data).toMatchObject({ kind: 'payment', link: 'https://checkout.paystack.com/abc', reference: 'ref_from_paystack', amount: 15000 })
    expect(recorded).toHaveLength(1)
  })
  it('without an email, or when asked for a generic link, uses a payment page that is not tracked', async () => {
    recorded.length = 0
    for (const args of [{ amount: 100, description: 'x' }, { amount: 100, description: 'x', customer_email: 'ada@x.com', generic: true }, { amount: 100, description: 'x', customer_email: 'not-an-email' }]) {
      const { f, calls } = fetcher()
      const r = await runPaystackTool('sk_test_1', cfg, 'create_payment_link', args, f, rec)
      expect(calls[0]!.path).toBe('/page')
      expect(r.data).toMatchObject({ kind: 'payment', link: 'https://paystack.com/pay/xyz', reference: null })
    }
    expect(recorded).toHaveLength(0)
  })
  it('rejects a bad amount', async () => {
    const { f } = fetcher()
    expect((await runPaystackTool('k', cfg, 'create_payment_link', { amount: -1, description: 'x' }, f, rec)).isError).toBe(true)
  })
})
