import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rpc: { data: { minutes_per_chat: 5, agents: [], series: [] } as unknown, error: null as unknown },
  rpcArgs: null as Record<string, unknown> | null,
  update: null as Record<string, unknown> | null,
  updateError: null as unknown,
}))

vi.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) },
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    supabase: {
      rpc: async (_n: string, a: Record<string, unknown>) => {
        h.rpcArgs = a
        return h.rpc
      },
      from: () => ({
        update: (v: Record<string, unknown>) => {
          h.update = v
          return { eq: async () => ({ error: h.updateError }) }
        },
      }),
    },
  }),
  toErrorResponse: () => ({ body: { error: 'error' }, status: 500 }),
}))

import { GET, PATCH } from './route'

type Res = { body: Record<string, unknown>; status: number }
const req = (url: string, body?: unknown) => new Request(url, { method: body ? 'PATCH' : 'GET', body: body ? JSON.stringify(body) : undefined })

beforeEach(() => {
  h.rpc = { data: { minutes_per_chat: 5, agents: [], series: [] }, error: null }
  h.rpcArgs = null
  h.update = null
  h.updateError = null
})

describe('GET /api/ai/results', () => {
  it('clamps days to 1-90 and defaults to 30', async () => {
    await GET(req('http://x/api/ai/results?days=500'))
    expect(h.rpcArgs).toEqual({ p_account: 'acc-1', p_days: 90 })
    await GET(req('http://x/api/ai/results'))
    expect(h.rpcArgs?.p_days).toBe(30)
  })
  it('returns the rows with the window', async () => {
    const res = (await GET(req('http://x/api/ai/results?days=7'))) as unknown as Res
    expect(res.status).toBe(200)
    expect(res.body.days).toBe(7)
    expect(res.body.minutes_per_chat).toBe(5)
  })
  it('500s when the function fails', async () => {
    h.rpc = { data: null, error: { message: 'boom' } }
    expect(((await GET(req('http://x/api/ai/results'))) as unknown as Res).status).toBe(500)
  })
})

describe('PATCH /api/ai/results', () => {
  it('saves a valid assumption', async () => {
    const res = (await PATCH(req('http://x', { minutes_per_chat: 8 }))) as unknown as Res
    expect(res.status).toBe(200)
    expect(h.update).toEqual({ ai_minutes_per_chat: 8 })
  })
  it('rejects junk with 400 and writes nothing', async () => {
    const res = (await PATCH(req('http://x', { minutes_per_chat: 0 }))) as unknown as Res
    expect(res.status).toBe(400)
    expect(h.update).toBeNull()
  })
})
