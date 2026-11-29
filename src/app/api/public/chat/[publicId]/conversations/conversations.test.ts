import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  convRows: [] as unknown[],
  owned: null as unknown,
  filters: [] as Record<string, unknown>[],
}))

function fakeDb() {
  return {
    from(table: string) {
      const f: Record<string, unknown> = { table }
      const chain: Record<string, unknown> = {}
      for (const m of ['select', 'order', 'limit', 'neq']) chain[m] = () => chain
      chain.eq = (k: string, v: unknown) => { f[k] = v; return chain }
      chain.maybeSingle = async () => { h.filters.push(f); return { data: table === 'conversations' ? h.owned : null } }
      chain.then = (res: (v: unknown) => unknown) => {
        h.filters.push(f)
        const data = table === 'conversations' ? h.convRows : []
        return Promise.resolve({ data, error: null }).then(res)
      }
      return chain
    },
  }
}

vi.mock('@/lib/chat/http', async (orig) => ({
  ...(await orig<object>()),
  authorizeVisitorIdentity: async () => ({
    ok: true,
    value: { db: fakeDb(), token: { cid: 'c0', aid: 'acc-1', sub: 'vis-12345678', role: 'visitor', exp: 9e9 }, form: { account_id: 'acc-1' }, contactId: 'contact-1' },
  }),
}))
vi.mock('@/lib/chat/secret', () => ({ chatSecret: async () => 'test-secret' }))

import { GET } from './route'
import { POST } from './open/route'

const ctx = { params: Promise.resolve({ publicId: 'abc123def456' }) }
const req = (body?: unknown) => new Request('http://x/api', { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })

beforeEach(() => {
  h.convRows = []
  h.owned = null
  h.filters = []
})

describe('visitor conversation history', () => {
  it('lists only the visitor\'s own web_chat conversations and renews the token', async () => {
    h.convRows = [{ id: 'conv-1', status: 'open', created_at: '2026-01-01T00:00:00Z' }]
    const res = await GET(req(), ctx)
    const j = await res.json()
    expect(j.ok).toBe(true)
    expect(j.conversations).toHaveLength(1)
    expect(j.conversations[0]).toMatchObject({ id: 'conv-1', status: 'open' })
    expect(typeof j.token).toBe('string')
    const q = h.filters.find((f) => f.table === 'conversations')!
    expect(q).toMatchObject({ account_id: 'acc-1', contact_id: 'contact-1', channel: 'web_chat' })
  })

  it('refuses to open a conversation that is not the visitor\'s own', async () => {
    h.owned = null
    const res = await POST(req({ conversationId: '11111111-1111-4111-8111-111111111111' }), ctx)
    expect(res.status).toBe(404)
  })

  it('opens one of their own and returns a token for that conversation', async () => {
    h.owned = { id: '11111111-1111-4111-8111-111111111111' }
    const res = await POST(req({ conversationId: '11111111-1111-4111-8111-111111111111' }), ctx)
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.conversationId).toBe('11111111-1111-4111-8111-111111111111')
    expect(typeof j.token).toBe('string')
    const q = h.filters.find((f) => f.table === 'conversations')!
    expect(q).toMatchObject({ contact_id: 'contact-1', channel: 'web_chat', account_id: 'acc-1' })
  })

  it('rejects a malformed id', async () => {
    const res = await POST(req({ conversationId: 'nope' }), ctx)
    expect(res.status).toBe(400)
  })
})
