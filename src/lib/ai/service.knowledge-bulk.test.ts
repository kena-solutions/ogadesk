import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { bulkAgents } from './service'

/** Stateful fake of ai_agents, ai_agent_knowledge and ai_knowledge_sources, enough for the knowledge bulk actions. */
function fakeDb(agents: Record<string, string>, links: Record<string, string[]>, sources: string[]) {
  const modes = { ...agents }
  const linked: Record<string, string[]> = JSON.parse(JSON.stringify(links))
  const db = {
    from: (table: string) => {
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
      let payload: unknown = null
      const f: Record<string, unknown> = {}
      const chain: Record<string, unknown> = {
        select: () => chain,
        order: () => chain,
        insert: (p: unknown) => ((op = 'insert'), (payload = p), chain),
        update: (p: unknown) => ((op = 'update'), (payload = p), chain),
        delete: () => ((op = 'delete'), chain),
        eq: (c: string, v: unknown) => ((f[c] = v), chain),
        in: (c: string, v: unknown) => ((f[`in:${c}`] = v), chain),
        maybeSingle: async () => {
          if (table === 'ai_agents') {
            const id = f.id as string
            if (!(id in modes)) return { data: null, error: null }
            if (op === 'update' && payload && typeof payload === 'object' && 'knowledge_mode' in payload) modes[id] = (payload as { knowledge_mode: string }).knowledge_mode
            return { data: { id, knowledge_mode: modes[id], is_default: false }, error: null }
          }
          return { data: null, error: null }
        },
        then: (resolve: (v: unknown) => void) => {
          if (table === 'ai_knowledge_sources') {
            const want = f['in:id'] as string[] | undefined
            resolve({ data: sources.filter((s) => !want || want.includes(s)).map((id) => ({ id })), error: null })
          } else if (table === 'ai_agent_knowledge') {
            const agent = f.agent_id as string
            if (op === 'insert') for (const r of payload as { agent_id: string; source_id: string }[]) (linked[r.agent_id] ??= []).push(r.source_id)
            else if (op === 'delete') linked[agent] = (linked[agent] ?? []).filter((s) => !(f['in:source_id'] as string[]).includes(s))
            resolve({ data: (linked[agent] ?? []).map((source_id) => ({ source_id })), error: null })
          } else resolve({ data: [], error: null })
        },
      }
      return chain
    },
  }
  return { db: db as unknown as SupabaseClient, modes, linked }
}

describe('bulkAgents: knowledge', () => {
  it('adds sources to selected-mode agents without dropping what they have', async () => {
    const { db, linked } = fakeDb({ a: 'selected', b: 'selected' }, { a: ['s1'], b: [] }, ['s1', 's2', 's3'])
    const r = await bulkAgents(db, 'acct', { ids: ['a', 'b'], action: 'knowledge_add', source_ids: ['s1', 's2'] })
    expect(r).toEqual({ ok: true, data: { done: ['a', 'b'], skipped: [] } })
    expect([...linked.a].sort()).toEqual(['s1', 's2'])
    expect([...linked.b].sort()).toEqual(['s1', 's2'])
  })

  it('removes only the picked sources', async () => {
    const { db, linked } = fakeDb({ a: 'selected' }, { a: ['s1', 's2', 's3'] }, ['s1', 's2', 's3'])
    await bulkAgents(db, 'acct', { ids: ['a'], action: 'knowledge_remove', source_ids: ['s2'] })
    expect([...linked.a].sort()).toEqual(['s1', 's3'])
  })

  it('leaves an agent that uses the whole library alone when adding', async () => {
    const { db, modes, linked } = fakeDb({ a: 'all' }, {}, ['s1', 's2'])
    const r = await bulkAgents(db, 'acct', { ids: ['a'], action: 'knowledge_add', source_ids: ['s1'] })
    expect(r).toMatchObject({ ok: true, data: { done: ['a'] } })
    expect(modes.a).toBe('all')
    expect(linked.a).toBeUndefined()
  })

  it('turns an all-library agent into the rest of the library when removing', async () => {
    const { db, modes, linked } = fakeDb({ a: 'all' }, {}, ['s1', 's2', 's3'])
    await bulkAgents(db, 'acct', { ids: ['a'], action: 'knowledge_remove', source_ids: ['s2'] })
    expect(modes.a).toBe('selected')
    expect([...linked.a].sort()).toEqual(['s1', 's3'])
  })

  it('reports unknown agents and needs at least one source', async () => {
    const { db } = fakeDb({ a: 'selected' }, {}, ['s1'])
    expect(await bulkAgents(db, 'acct', { ids: ['zzz'], action: 'knowledge_add', source_ids: ['s1'] })).toEqual({ ok: true, data: { done: [], skipped: [{ id: 'zzz', code: 'not_found' }] } })
    expect(await bulkAgents(db, 'acct', { ids: ['a'], action: 'knowledge_add', source_ids: [] })).toMatchObject({ ok: false, status: 400 })
  })
})
