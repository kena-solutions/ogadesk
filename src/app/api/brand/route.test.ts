import { beforeEach, describe, expect, it, vi } from 'vitest'

const role = vi.hoisted(() => vi.fn())
const upsert = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/account', () => ({ requireRole: role, toErrorResponse: () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }) }))
vi.mock('@/lib/channels/access', () => ({ channelState: async () => ({ visible: ['email'] }) }))
vi.mock('@/lib/channels/gate-cache', () => ({ cachedGate: (_k: string, f: () => Promise<boolean>) => f() }))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { website: 'https://a.test/', name: 'Acme', logo_url: 'https://s.test/l.png', colors: ['#d9480f'], heading_font: 'serif', body_font: 'sans', social: [] } }) }) }),
      upsert: (row: unknown) => (upsert(row), { error: null }),
    }),
  }),
}))

import { GET, PUT } from './route'

const put = (brand: unknown) => PUT(new Request('http://x/api/brand', { method: 'PUT', body: JSON.stringify({ brand }) }))
let n = 0
beforeEach(() => {
  role.mockReset(); upsert.mockReset()
  role.mockResolvedValue({ accountId: 'a', userId: `u${n++}` })
})

describe('/api/brand', () => {
  it('reads the saved brand', async () => {
    const res = await GET()
    expect(await res.json()).toMatchObject({ brand: { name: 'Acme', headingFont: 'serif', colors: ['#d9480f'] } })
    expect(role).toHaveBeenCalledWith('viewer')
  })
  it('saves a cleaned brand: bad colours, http links, unknown fonts and networks are dropped', async () => {
    const res = await put({ website: 'http://a.test', name: ' Acme ', logoUrl: 'javascript:x', colors: ['#D9480F', 'red', '#d9480f', '#111111'], headingFont: 'comic', bodyFont: 'mono', social: [{ network: 'x', url: 'https://x.com/a' }, { network: 'x', url: 'https://x.com/b' }, { network: 'myspace', url: 'https://m.test/a' }, { network: 'facebook', url: 'http://fb.test/a' }] })
    expect(res.status).toBe(200)
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ account_id: 'a', website: '', name: 'Acme', logo_url: '', colors: ['#d9480f', '#111111'], heading_font: 'sans', body_font: 'mono', social: [{ network: 'x', url: 'https://x.com/a' }] }))
  })
  it('needs an admin to save and rejects a missing brand', async () => {
    await put({})
    expect(role).toHaveBeenCalledWith('admin')
    expect((await PUT(new Request('http://x/api/brand', { method: 'PUT', body: '{}' }))).status).toBe(400)
  })
})
