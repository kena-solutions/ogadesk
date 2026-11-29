import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rows: [{ id: 's1' }] as { id: string }[],
  patch: null as Record<string, unknown> | null,
  filters: [] as [string, unknown][],
}))

vi.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) },
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    supabase: {
      from: () => {
        const chain = {
          update: (p: Record<string, unknown>) => {
            h.patch = p
            return chain
          },
          eq: (c: string, v: unknown) => {
            h.filters.push([c, v])
            return chain
          },
          select: async () => ({ data: h.rows, error: null }),
        }
        return chain
      },
    },
  }),
  toErrorResponse: () => ({ body: { error: 'error' }, status: 500 }),
}))

import { PATCH } from './route'

type Res = { body: Record<string, unknown>; status: number }
const patch = (body: unknown) =>
  PATCH(new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 's1' }) }) as unknown as Promise<Res>

beforeEach(() => {
  h.rows = [{ id: 's1' }]
  h.patch = null
  h.filters = []
})

describe('PATCH /api/ai/suggestions/:id', () => {
  it('decides only this workspace’s pending suggestion', async () => {
    const res = await patch({ status: 'accepted' })
    expect(res.status).toBe(200)
    expect(h.patch).toMatchObject({ status: 'accepted', decided_by: 'user-1' })
    expect(h.filters).toEqual(expect.arrayContaining([['id', 's1'], ['account_id', 'acc-1'], ['status', 'pending']]))
  })
  it('rejects other statuses', async () => {
    expect((await patch({ status: 'pending' })).status).toBe(400)
    expect(h.patch).toBeNull()
  })
  it('404s when it was already handled', async () => {
    h.rows = []
    expect((await patch({ status: 'dismissed' })).status).toBe(404)
  })
})
