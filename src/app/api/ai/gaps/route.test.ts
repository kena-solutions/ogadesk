import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ row: null as Record<string, unknown> | null, error: null as unknown }))

vi.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) },
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    supabase: {
      from: () => ({
        upsert: async (row: Record<string, unknown>) => {
          h.row = row
          return { error: h.error }
        },
      }),
    },
  }),
  toErrorResponse: () => ({ body: { error: 'error' }, status: 500 }),
}))

import { POST } from './route'

type Res = { body: Record<string, unknown>; status: number }
const post = (body: unknown) => POST(new Request('http://x/api/ai/gaps', { method: 'POST', body: JSON.stringify(body) })) as unknown as Promise<Res>

beforeEach(() => {
  h.row = null
  h.error = null
})

describe('POST /api/ai/gaps', () => {
  it('stores the normalised question with its state', async () => {
    const res = await post({ question: '  Do you SHIP to Mars? ', state: 'answered' })
    expect(res.status).toBe(200)
    expect(h.row).toMatchObject({ account_id: 'acc-1', question_key: 'do you ship to mars?', state: 'answered' })
  })
  it('rejects a blank question or an unknown state', async () => {
    expect((await post({ question: '  ', state: 'answered' })).status).toBe(400)
    expect((await post({ question: 'x', state: 'deleted' })).status).toBe(400)
    expect(h.row).toBeNull()
  })
  it('500s when saving fails', async () => {
    h.error = { message: 'boom' }
    expect((await post({ question: 'x', state: 'dismissed' })).status).toBe(500)
  })
})
