import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()
const smsAccess = vi.fn()

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(async () => ({ accountId: 'acc' })),
  toErrorResponse: (err: unknown) => Response.json({ error: String(err) }, { status: 401 }),
}))
vi.mock('@/lib/channels/sms/access', () => ({ smsAccess: () => smsAccess() }))
vi.mock('@/lib/billing/entitlements', () => ({ getEntitlements: async () => ({ limits: { emails_per_month: 1000 } }) }))
vi.mock('@/lib/channels/email/credits', () => ({ emailUsage: async () => ({ today: 3, month: 40, balance: 200 }) }))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => {
    const row = { data: { balance: 70, free: 10 } }
    const query = { select: () => query, eq: () => query, limit: async () => ({ data: [{ id: 'd' }] }), maybeSingle: async () => row }
    return { rpc: (name: string, args: unknown) => rpc(name, args), from: () => query }
  },
}))

import { GET } from './route'

const get = (query: string) => GET(new Request(`https://x.test/api/dashboard/messaging?${query}`))

beforeEach(() => {
  rpc.mockReset().mockImplementation(async (name: string) => ({ data: name === 'sms_signup_credits' ? 5 : { sources: {} }, error: null }))
  smsAccess.mockReset().mockResolvedValue({ enabled: true })
})

describe('GET /api/dashboard/messaging', () => {
  it('rejects an unknown channel', async () => {
    expect((await get('channel=fax')).status).toBe(400)
  })

  it('refuses SMS where it is not offered', async () => {
    smsAccess.mockResolvedValue({ enabled: false })
    expect((await get('channel=sms')).status).toBe(403)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('answers SMS credits, and falls back to 7 days and UTC for junk', async () => {
    const body = await (await get('channel=sms&days=999&tz=Mars/Base')).json()
    expect(body.sms).toEqual({ balance: 70, free: 10, claimable: 5 })
    expect(rpc).toHaveBeenCalledWith('channel_send_stats', { p_account: 'acc', p_channel: 'sms', p_days: 7, p_tz: 'UTC' })
  })

  it('answers the email allowance and bought credits', async () => {
    const body = await (await get('channel=email&days=30&tz=Africa/Lagos')).json()
    expect(body.email).toEqual({ today: 3, month: 40, bought: 200, daily: null, monthly: 1000, connected: true })
    expect(rpc).toHaveBeenCalledWith('channel_send_stats', { p_account: 'acc', p_channel: 'email', p_days: 30, p_tz: 'Africa/Lagos' })
  })

  it('adds the transactional sends, and still answers when they cannot be read', async () => {
    const stats = { sent: 1, delivered: 1, failed: 0, recent: [] }
    rpc.mockImplementation(async (name: string) => ({ data: name === 'channel_transactional_stats' ? stats : { sources: {} }, error: null }))
    expect((await (await get('channel=email')).json()).transactional).toEqual(stats)
    rpc.mockImplementation(async (name: string) => (name === 'channel_transactional_stats' ? { data: null, error: { message: 'boom' } } : { data: { sources: {} }, error: null }))
    const res = await get('channel=email')
    expect(res.status).toBe(200)
    expect((await res.json()).transactional).toBeNull()
  })

  it('reports a database failure', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    expect((await get('channel=email')).status).toBe(500)
  })
})
