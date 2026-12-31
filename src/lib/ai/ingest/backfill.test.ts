import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  candidates: [] as { account_id: string; document_id: string }[],
  rpcError: null as unknown,
  embedders: {} as Record<string, boolean>,
  updates: [] as { ids: string[]; account: string; patch: Record<string, unknown> }[],
}))

vi.mock('../embedder', () => ({
  loadEmbedder: async (_db: unknown, account: string) => ({ embed: h.embedders[account] ? async () => [] : null, source: h.embedders[account] ? 'own' : 'none', corrupt: false }),
}))

import { requeueKeywordOnly } from './backfill'

const db = {
  rpc: async () => ({ data: h.candidates, error: h.rpcError }),
  from: () => ({
    update: (patch: Record<string, unknown>) => ({
      in: (_c: string, ids: string[]) => ({
        eq: async (_c2: string, account: string) => {
          h.updates.push({ ids, account, patch })
          return { error: null }
        },
      }),
    }),
  }),
} as never

beforeEach(() => {
  h.candidates = []
  h.rpcError = null
  h.embedders = {}
  h.updates = []
})

describe('requeueKeywordOnly', () => {
  it('does nothing when no document is keyword-only', async () => {
    expect(await requeueKeywordOnly(db)).toEqual({ requeued: 0 })
    expect(h.updates).toEqual([])
  })
  it('does nothing when the function errors', async () => {
    h.candidates = [{ account_id: 'a', document_id: 'd1' }]
    h.rpcError = { message: 'x' }
    expect(await requeueKeywordOnly(db)).toEqual({ requeued: 0 })
  })
  it('queues documents only for accounts that can embed, clearing the hash', async () => {
    h.candidates = [
      { account_id: 'a', document_id: 'd1' },
      { account_id: 'a', document_id: 'd2' },
      { account_id: 'b', document_id: 'd3' },
    ]
    h.embedders = { a: true, b: false }
    expect(await requeueKeywordOnly(db)).toEqual({ requeued: 2 })
    expect(h.updates).toHaveLength(1)
    expect(h.updates[0]).toMatchObject({ account: 'a', ids: ['d1', 'd2'], patch: { status: 'queued', content_hash: null } })
  })
  it('tries at most three accounts per run', async () => {
    h.candidates = ['a', 'b', 'c', 'd'].map((a) => ({ account_id: a, document_id: `d-${a}` }))
    h.embedders = { a: true, b: true, c: true, d: true }
    expect(await requeueKeywordOnly(db)).toEqual({ requeued: 3 })
  })
})
