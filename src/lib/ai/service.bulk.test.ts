import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { bulkAgents, BULK_MAX } from './service'

/** A tiny fake of the two tables bulkAgents touches (ai_agents). */
function fakeDb(agents: { id: string; is_default: boolean }[]) {
  const updates: { id: string; payload: Record<string, unknown> }[] = []
  const deleted: string[] = []
  const db = {
    from: () => {
      let mode: 'select' | 'update' | 'delete' = 'select'
      let payload: Record<string, unknown> = {}
      let id = ''
      const chain: Record<string, unknown> = {
        select: () => chain,
        order: () => chain,
        insert: () => Promise.resolve({ error: null }),
        update: (p: Record<string, unknown>) => ((mode = 'update'), (payload = p), chain),
        delete: () => ((mode = 'delete'), chain),
        eq: (col: string, v: string) => {
          if (col === 'id') id = v
          return chain
        },
        maybeSingle: async () => {
          const row = agents.find((a) => a.id === id)
          if (mode === 'update' && row) updates.push({ id, payload })
          return { data: row ?? null, error: null }
        },
        then: (resolve: (v: unknown) => void) => {
          if (mode === 'delete') deleted.push(id)
          resolve({ data: [], error: null })
        },
      }
      return chain
    },
  }
  return { db: db as unknown as SupabaseClient, updates, deleted }
}

describe('bulkAgents', () => {
  it('turns agents on or off, auto-reply following the switch', async () => {
    const { db, updates } = fakeDb([{ id: 'a', is_default: false }, { id: 'b', is_default: true }])
    const r = await bulkAgents(db, 'acct', { ids: ['a', 'b'], action: 'off' })
    expect(r).toEqual({ ok: true, data: { done: ['a', 'b'], skipped: [] } })
    expect(updates.map((u) => u.payload)).toEqual([
      { is_active: false, auto_reply_enabled: false },
      { is_active: false, auto_reply_enabled: false },
    ])
  })

  it('deletes agents but keeps the default one, and reports unknown ones', async () => {
    const { db, deleted } = fakeDb([{ id: 'a', is_default: false }, { id: 'd', is_default: true }])
    const r = await bulkAgents(db, 'acct', { ids: ['a', 'd', 'zzz'], action: 'delete' })
    expect(r).toEqual({
      ok: true,
      data: { done: ['a'], skipped: [{ id: 'd', code: 'default_undeletable' }, { id: 'zzz', code: 'not_found' }] },
    })
    expect(deleted).toEqual(['a'])
  })

  it('applies only the allowed shared settings', async () => {
    const { db, updates } = fakeDb([{ id: 'a', is_default: false }])
    const r = await bulkAgents(db, 'acct', {
      ids: ['a'],
      action: 'update',
      patch: { reply_mode: 'always', name: 'Hacked', is_default: true, auto_reply_max_per_conversation: null },
    })
    expect(r.ok).toBe(true)
    expect(updates[0].payload).toEqual({ reply_mode: 'always', auto_reply_max_per_conversation: null })
  })

  it('rejects empty, oversized or unknown requests', async () => {
    const { db } = fakeDb([])
    expect(await bulkAgents(db, 'acct', { ids: [], action: 'on' })).toMatchObject({ ok: false, status: 400 })
    expect(await bulkAgents(db, 'acct', { ids: Array.from({ length: BULK_MAX + 1 }, (_, i) => `x${i}`), action: 'on' })).toMatchObject({ ok: false })
    expect(await bulkAgents(db, 'acct', { ids: ['a'], action: 'explode' })).toMatchObject({ ok: false })
    expect(await bulkAgents(db, 'acct', { ids: ['a'], action: 'update', patch: { name: 'x' } })).toMatchObject({ ok: false })
  })
})
