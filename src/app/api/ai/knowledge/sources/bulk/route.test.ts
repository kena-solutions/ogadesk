import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  deleted: [] as string[],
  removedFiles: [] as string[],
  reindexed: [] as string[],
  role: 'agent' as 'agent' | 'admin',
}))

vi.mock('@/lib/auth/account', () => ({
  toErrorResponse: () => new Response('error', { status: 500 }),
  requireRole: async () => {
    const select = {
      eq: () => select,
      in: async (_: string, ids: string[]) => ({ data: h.rows.filter((r) => r.account_id === 'acc' && ids.includes(r.id as string)), error: null }),
    }
    const del = { eq: () => del, in: async (_: string, ids: string[]) => { h.deleted.push(...ids); return { error: null } } }
    return { accountId: 'acc', userId: 'me', role: h.role, supabase: { from: () => ({ select: () => select, delete: () => del }) } }
  },
}))
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({ storage: { from: () => ({ remove: async (p: string[]) => { h.removedFiles.push(...p); return { error: null } } }) } }),
}))
vi.mock('@/lib/ai/ingest/route-helpers', () => ({
  IN_REQUEST_BUDGET_MS: 1,
  canEditSource: (ctx: { role: string; userId: string }, by: string) => ctx.role === 'admin' || by === ctx.userId,
}))
vi.mock('@/lib/ai/ingest/pipeline', () => ({
  SOURCE_COLUMNS: 'id',
  runKnowledgeQueue: vi.fn(async () => ({})),
  queueSourceSync: vi.fn(async (_: unknown, s: { id: string }) => { h.reindexed.push(s.id) }),
}))

import { POST } from './route'

const call = (body: unknown) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }))
const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, account_id: 'acc', type: 'url', created_by: 'me', config: {}, ...extra })

beforeEach(() => {
  h.deleted = []
  h.removedFiles = []
  h.reindexed = []
  h.role = 'agent'
  h.rows = [
    row('mine', { type: 'file', config: { storagePath: 'account-acc/a.pdf' } }),
    row('theirs', { created_by: 'someone' }),
    row('foreign', { account_id: 'other' }),
  ]
})

describe('knowledge bulk', () => {
  it("deletes only what the person may change, and the file with it", async () => {
    const res = await call({ action: 'delete', ids: ['mine', 'theirs', 'foreign'] })
    expect(await res.json()).toEqual({ done: ['mine'], skipped: 2 })
    expect(h.deleted).toEqual(['mine'])
    expect(h.removedFiles).toEqual(['account-acc/a.pdf'])
  })

  it('lets an admin re-index everyone’s sources in this account', async () => {
    h.role = 'admin'
    h.rows[0] = row('mine')
    const res = await call({ action: 'reindex', ids: ['mine', 'theirs', 'foreign'] })
    expect(await res.json()).toEqual({ done: ['mine', 'theirs'], skipped: 1 })
    expect(h.reindexed).toEqual(['mine', 'theirs'])
  })

  it('refuses an unknown action or an empty list', async () => {
    expect((await call({ action: 'wipe', ids: ['mine'] })).status).toBe(400)
    expect((await call({ action: 'delete', ids: [] })).status).toBe(400)
  })
})
