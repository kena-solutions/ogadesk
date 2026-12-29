import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ visible: ['email'] as string[], gate: vi.fn() }))

vi.mock('@/lib/auth/account', () => ({ requireRole: vi.fn(async () => ({ accountId: 'acc', userId: 'u' })), toErrorResponse: (e: unknown) => new Response(JSON.stringify({ error: String(e) }), { status: 500 }) }))
vi.mock('@/lib/channels/access', () => ({ channelState: async () => (h.gate(), { visible: h.visible }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: () => ({ success: true }), rateLimitResponse: () => new Response(null, { status: 429 }), RATE_LIMITS: { adminAction: {} } }))

import { clearGateCache } from '@/lib/channels/gate-cache'

import { EmailDomainError } from './domains'
import { withEmail } from './route-helpers'

beforeEach(() => {
  clearGateCache()
  h.visible = ['email']
  h.gate.mockClear()
})

describe('withEmail', () => {
  it('a read starts at the same time as the channel check', async () => {
    const order: string[] = []
    h.gate.mockImplementation(() => order.push('gate'))
    const res = await withEmail('viewer', async () => (order.push('run'), { ok: true }), { read: true })
    expect(order).toEqual(['gate', 'run'])
    expect(await res.json()).toEqual({ ok: true })
  })
  it('drops the answer of a read when the channel is off', async () => {
    h.visible = []
    const res = await withEmail('viewer', async () => ({ secret: 1 }), { read: true })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'unavailable' })
  })
  it('a write still waits for the channel check', async () => {
    h.visible = []
    const run = vi.fn(async () => ({}))
    const res = await withEmail('admin', run)
    expect(res.status).toBe(403)
    expect(run).not.toHaveBeenCalled()
  })
  it('an error of a read is still answered as before', async () => {
    const res = await withEmail('viewer', async () => { throw new EmailDomainError('not_found', 404) }, { read: true })
    expect(res.status).toBe(404)
  })
  it('asks the channel once for a minute', async () => {
    await withEmail('viewer', async () => ({}), { read: true })
    await withEmail('viewer', async () => ({}), { read: true })
    expect(h.gate).toHaveBeenCalledTimes(1)
  })
})
