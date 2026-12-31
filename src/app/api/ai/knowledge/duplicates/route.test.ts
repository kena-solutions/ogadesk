import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  updates: [] as { table: string; payload: Record<string, unknown> }[],
  deleted: [] as string[],
  reindexed: [] as string[],
  role: 'agent' as 'agent' | 'admin',
}))

/** Enough of the query builder for the route: filters are ignored except the id of a delete. */
function builder(table: string) {
  let deleting = false
  const q: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown) => resolve({ data: h.tables[table] ?? [], error: null }),
  }
  for (const name of ['select', 'in', 'not', 'order']) q[name] = () => q
  q.eq = (column: string, value: string) => {
    if (deleting && column === 'id') h.deleted.push(value)
    return q
  }
  q.delete = () => ((deleting = true), q)
  q.update = (payload: Record<string, unknown>) => (h.updates.push({ table, payload }), q)
  return q
}

vi.mock('@/lib/auth/account', () => ({
  toErrorResponse: () => new Response('error', { status: 500 }),
  requireRole: async () => ({ accountId: 'acc', userId: 'me', role: h.role, supabase: { from: builder } }),
}))
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({ rpc: async () => ({ data: [], error: null }) }) }))
vi.mock('@/lib/ai/embedder', () => ({ loadEmbedder: async () => ({ embed: null }), isQuietEmbedError: () => false }))
vi.mock('@/lib/ai/ingest/route-helpers', () => ({
  IN_REQUEST_BUDGET_MS: 1,
  canEditSource: (ctx: { role: string; userId: string }, by: string) => ctx.role === 'admin' || by === ctx.userId,
}))
vi.mock('@/lib/ai/ingest/pipeline', () => ({
  runKnowledgeQueue: vi.fn(async (_: unknown, o: { onlySourceId: string }) => h.reindexed.push(o.onlySourceId)),
}))
vi.mock('@/lib/ai/ingest/source-actions', () => ({ removeSourceFile: vi.fn(async () => {}) }))

import { POST } from './route'

const call = async (body: unknown) => (await POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }))).json()
const source = (id: string, type = 'qa', created_by = 'me') => ({ id, name: id, type, created_by, config: {} })
const pick = (documentId: string, index: number, question: string, answer: string) => ({ documentId, index, question, answer })

beforeEach(() => {
  h.updates = []
  h.deleted = []
  h.reindexed = []
  h.role = 'agent'
  h.tables = {
    ai_knowledge_sources: [source('s1'), source('s2'), source('s3', 'qa', 'someone')],
    ai_knowledge_documents: [
      { id: 'd1', source_id: 's1', content: 'Q: Hours?\nA: 9\n\nQ: Refunds?\nA: Yes' },
      { id: 'd2', source_id: 's2', content: 'Q: hours\nA: 9' },
      { id: 'd3', source_id: 's3', content: 'Q: Hours?\nA: 9' },
    ],
  }
})

describe('knowledge duplicates', () => {
  it('flags pairs already in the library, and repeats within the list', async () => {
    const res = await call({
      action: 'check',
      pairs: [
        { question: 'HOURS', answer: '9' },
        { question: 'Refunds?', answer: 'No' },
        { question: 'New one', answer: 'x' },
        { question: 'new one?', answer: 'x' },
      ],
    })
    expect(res.matches.map((m: { index: number; kind: string; skip: boolean }) => [m.index, m.kind, m.skip])).toEqual([
      [0, 'identical', true],
      [1, 'similar', false],
      [3, 'identical', true],
    ])
  })

  it('rewrites a Q&A source without the removed pair and re-indexes it', async () => {
    const res = await call({ action: 'remove', pairs: [pick('d1', 0, 'Hours?', '9')] })
    expect(res).toEqual({ removed: 1, skipped: 0 })
    expect(h.updates[0]).toMatchObject({ table: 'ai_knowledge_documents', payload: { content: 'Q: Refunds?\nA: Yes', status: 'queued' } })
    expect(h.reindexed).toEqual(['s1'])
    expect(h.deleted).toEqual([])
  })

  it('deletes a source left empty', async () => {
    await call({ action: 'remove', pairs: [pick('d2', 0, 'hours', '9')] })
    expect(h.deleted).toEqual(['s2'])
    expect(h.reindexed).toEqual([])
  })

  it('skips what the person may not change, and what has changed since', async () => {
    const res = await call({ action: 'remove', pairs: [pick('d3', 0, 'Hours?', '9'), pick('d1', 0, 'Hours?', '10')] })
    expect(res).toEqual({ removed: 0, skipped: 2 })
    expect(h.deleted).toEqual([])
    expect(h.updates).toEqual([])
  })

  it('never deletes the last copy of a document, or a web page', async () => {
    h.tables.ai_knowledge_sources = [source('t1', 'text'), source('t2', 'text'), source('w1', 'url')]
    h.tables.ai_knowledge_documents = [
      { id: 'a', source_id: 't1', content_hash: 'x' },
      { id: 'b', source_id: 't2', content_hash: 'x' },
      { id: 'c', source_id: 'w1', content_hash: 'x' },
    ]
    expect(await call({ action: 'remove', documents: ['c'] })).toEqual({ removed: 0, skipped: 1 })
    h.tables.ai_knowledge_documents = h.tables.ai_knowledge_documents.slice(0, 2)
    expect(await call({ action: 'remove', documents: ['a', 'b'] })).toEqual({ removed: 1, skipped: 1 })
    expect(h.deleted).toEqual(['t1'])
  })
})
