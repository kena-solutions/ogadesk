import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const applied: { userId: string | null; system?: boolean }[] = []
vi.mock('@/lib/field-packs/apply', () => ({
  applyPack: async (ctx: { userId: string | null; system?: boolean }) => {
    applied.push({ userId: ctx.userId, system: ctx.system })
    return { errors: [] }
  },
}))
vi.mock('@/lib/custom-fields/server', () => ({ createRecord: async () => ({ ok: false, status: 404, error: 'x' }), updateRecord: async () => ({ ok: false, status: 404, error: 'x' }) }))
import { ensureSystemTable } from './records'
import { PAYMENTS_PACK } from '@/lib/field-packs/payments'

function membersDb(rows: { user_id: string; account_role: string }[]) {
  const chain: Record<string, unknown> = {}
  const proxy: unknown = new Proxy(chain, {
    get(_t, prop: string) {
      if (prop === 'then') return (res: (v: unknown) => unknown) => res({ data: rows, error: null })
      return () => proxy
    },
  })
  return { from: () => proxy } as unknown as SupabaseClient
}

describe('ensureSystemTable', () => {
  it('writes as the workspace owner, because custom_fields.user_id is NOT NULL', async () => {
    applied.length = 0
    const ok = await ensureSystemTable(membersDb([{ user_id: 'admin-1', account_role: 'admin' }, { user_id: 'owner-1', account_role: 'owner' }]), 'acct-owner', PAYMENTS_PACK)
    expect(ok).toBe(true)
    expect(applied).toEqual([{ userId: 'owner-1', system: true }])
  })
  it('falls back to an admin when there is no owner row, and gives up (without throwing) when nobody can be named', async () => {
    applied.length = 0
    expect(await ensureSystemTable(membersDb([{ user_id: 'admin-2', account_role: 'admin' }]), 'acct-admin', PAYMENTS_PACK)).toBe(true)
    expect(applied[0]!.userId).toBe('admin-2')
    applied.length = 0
    expect(await ensureSystemTable(membersDb([]), 'acct-nobody', PAYMENTS_PACK)).toBe(false)
    expect(applied).toEqual([])
  })
})
