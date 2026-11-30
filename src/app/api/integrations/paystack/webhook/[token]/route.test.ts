import { describe, expect, it, vi } from 'vitest'

const state = { integ: { id: 'i1', status: 'connected', secrets: JSON.stringify({ secret_key: 'sk_test_abc' }) } as unknown, row: { id: 'p1', status: 'pending', reference: 'ogd_1' } as unknown }
const marked: unknown[] = []
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ filter: () => ({ maybeSingle: async () => ({ data: state.integ }) }) }) }) }) }),
}))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (s: string) => s }))
vi.mock('@/lib/ai/tools/executors/paystack', () => ({ verifyPaystackTransaction: async () => ({ status: 'success', amount: 150, currency: 'NGN', paidAt: '2026-12-01T10:00:00Z', channel: 'card', gatewayResponse: 'ok', reference: 'ogd_1' }) }))
vi.mock('@/lib/paystack/requests', () => ({
  findPaymentRow: async (_db: unknown, _a: string, _i: string, ref: string) => (ref === 'ogd_1' ? state.row : null),
  markPaymentResult: async (...a: unknown[]) => { marked.push(a); return true },
  verdictOf: (t: { status: string }) => (t.status === 'success' ? 'paid' : 'pending'),
}))
import { POST } from './route'

async function sign(body: string, secret = 'sk_test_abc') {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))).map((b) => b.toString(16).padStart(2, '0')).join('')
}
const TOKEN = 'a'.repeat(32)
const call = async (body: string, sig: string | null) => POST(new Request('http://x', { method: 'POST', body, headers: sig ? { 'x-paystack-signature': sig } : {} }), { params: Promise.resolve({ token: TOKEN }) })

describe('Paystack webhook', () => {
  it('rejects a missing or wrong signature', async () => {
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ogd_1' } })
    expect((await call(body, null)).status).toBe(401)
    expect((await call(body, await sign(body, 'someone-elses-key'))).status).toBe(401)
    expect(marked).toHaveLength(0)
  })
  it('marks a payment we created as paid after re-verifying it', async () => {
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ogd_1', amount: 1 } })
    expect((await call(body, await sign(body))).status).toBe(200)
    expect(marked).toHaveLength(1)
  })
  it('ignores references we did not create and other events', async () => {
    marked.length = 0
    const other = JSON.stringify({ event: 'charge.success', data: { reference: 'someone_elses' } })
    expect((await call(other, await sign(other))).status).toBe(200)
    const transfer = JSON.stringify({ event: 'transfer.success', data: { reference: 'ogd_1' } })
    expect((await call(transfer, await sign(transfer))).status).toBe(200)
    expect(marked).toHaveLength(0)
  })
  it('404s a malformed token', async () => {
    const r = await POST(new Request('http://x', { method: 'POST', body: '{}' }), { params: Promise.resolve({ token: 'short' }) })
    expect(r.status).toBe(404)
  })
})
