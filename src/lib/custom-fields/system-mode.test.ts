import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const gates: string[] = []
vi.mock('@/lib/billing/entitlements', () => {
  class PlanLimitError extends Error {}
  class FeatureLockedError extends Error {}
  return {
    PlanLimitError,
    FeatureLockedError,
    getLimit: async () => ({ limit: 0, planName: 'Free' }),
    assertFeature: async (_db: unknown, _a: string, f: string) => {
      gates.push(`feature:${f}`)
      throw new FeatureLockedError('Custom fields are not on your plan')
    },
    assertWithinLimit: async (_db: unknown, _a: string, key: string) => {
      gates.push(`limit:${key}`)
      throw new PlanLimitError('Plan limit reached')
    },
  }
})
import { createRecord, createTable, userRecordCount, type Ctx } from './server'

/** A chainable fake: every query method returns the chain; awaiting it gives no rows; single() gives a row. */
function fakeDb(log: string[] = [], table: Record<string, unknown> | null = null) {
  const chain: Record<string, unknown> = {}
  const proxy: unknown = new Proxy(chain, {
    get(_t, prop: string) {
      if (prop === 'then') return (res: (v: unknown) => unknown) => res({ data: [], count: 0, error: null })
      if (prop === 'single') return async () => ({ data: { id: 't1', key: 'appointments', label_field_key: 'title', min_role_edit: 'agent', source: 'appointments', field_type: 'text' }, error: null })
      if (prop === 'maybeSingle') return async () => ({ data: table, error: null })
      return (...args: unknown[]) => {
        log.push(`${prop}(${args.map((a) => JSON.stringify(a)).join(',')})`)
        return proxy
      }
    },
  })
  return { db: { from: () => proxy } as unknown as SupabaseClient, log }
}

const user = (db: SupabaseClient): Ctx => ({ db, accountId: 'a1', userId: 'u1', role: 'owner' })
const input = { name: 'Appointments', key: 'appointments', source: 'appointments', locked: true, columns: [{ name: 'Title', key: 'title', type: 'text' as const }] }

describe('system mode', () => {
  it('a customer on a plan without custom fields cannot create a table', async () => {
    gates.length = 0
    const r = await createTable(user(fakeDb().db), input)
    expect(r).toMatchObject({ ok: false, status: 402 })
    expect(gates).toContain('feature:custom_fields')
  })
  it('integration code (system) creates its tables without the feature gate or the table limit', async () => {
    gates.length = 0
    const r = await createTable({ ...user(fakeDb().db), system: true }, input)
    expect(r.ok).toBe(true)
    expect(gates).toEqual([])
  })
  it('rows in a pack-owned table are written without the row limit or feature gate; rows in a customer table are not', async () => {
    const tableRow = { id: 't1', key: 't', label_field_key: 'title', min_role_edit: 'agent', source: null }
    gates.length = 0
    const mine = await createRecord(user(fakeDb([], tableRow).db), 't', { title: 'x' })
    expect(mine).toMatchObject({ ok: false, status: 402 })
    expect(gates).toContain('feature:custom_fields')

    gates.length = 0
    await createRecord(user(fakeDb([], { ...tableRow, source: 'payments' }).db), 't', { title: 'x' })
    expect(gates).toEqual([])
  })
  it('counts only rows of the customer\'s own tables toward the row allowance', async () => {
    const { db, log } = fakeDb()
    await userRecordCount(db, 'a1')
    expect(log).toContain('is("custom_tables.source",null)')
  })
})
