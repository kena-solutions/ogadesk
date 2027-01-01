import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/integrations/manage', () => ({ sealSecrets: () => ({}) }))
vi.mock('@/lib/whatsapp/encryption', () => ({ encrypt: (s: string) => s }))

import { selectAdAccounts, selectedAdAccounts } from './connection'

describe('selectedAdAccounts', () => {
  it('reads the list, the single legacy account, or nothing', () => {
    expect(selectedAdAccounts({ ad_account_ids: ['1', '2'] })).toEqual(['1', '2'])
    expect(selectedAdAccounts({ ad_account_ids: [], ad_account_id: '9' })).toEqual([])
    expect(selectedAdAccounts({ ad_account_id: '9' })).toEqual(['9'])
    expect(selectedAdAccounts({})).toEqual([])
    expect(selectedAdAccounts(null)).toEqual([])
  })
})

function fakeDb(row: unknown) {
  const writes: { table: string; op: string; value?: unknown; filters: string[] }[] = []
  const db = {
    from: (table: string) => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }),
      update: (value: unknown) => ({ eq: async () => (writes.push({ table, op: 'update', value, filters: [] }), { error: null }) }),
      delete: () => {
        const w = { table, op: 'delete', filters: [] as string[] }
        writes.push(w)
        const q = { eq: () => q, in: (c: string, v: unknown) => (w.filters.push(`in:${c}=${String(v)}`), q), is: (c: string) => (w.filters.push(`is:${c}=null`), q), then: (ok: (v: unknown) => unknown) => Promise.resolve({}).then(ok) }
        return q
      },
    }),
  }
  return { db: db as never, writes }
}

const accounts = [{ id: '1', name: 'A', currency: 'NGN' }, { id: '2', name: 'B', currency: 'USD' }, { id: '3', name: 'C', currency: null }]

describe('selectAdAccounts', () => {
  it('saves the ticked list and deletes the spend of accounts that were un-ticked', async () => {
    const { db, writes } = fakeDb({ id: 'i', kind: 'tiktok_ads', config: { accounts, ad_account_ids: ['1', '2'] } })
    expect(await selectAdAccounts(db, 'a', 'i', ['2', '3'])).toBe(true)
    expect((writes.find((w) => w.op === 'update')!.value as { config: { ad_account_ids: string[] } }).config.ad_account_ids).toEqual(['2', '3'])
    expect(writes.find((w) => w.op === 'delete')!.filters).toEqual(['in:ad_account_id=1'])
  })
  it('moves a legacy single account to the list and drops its untagged rows when it is un-ticked', async () => {
    const { db, writes } = fakeDb({ id: 'i', kind: 'tiktok_ads', config: { accounts, ad_account_id: '1' } })
    expect(await selectAdAccounts(db, 'a', 'i', ['2'])).toBe(true)
    const cfg = (writes.find((w) => w.op === 'update')!.value as { config: Record<string, unknown> }).config
    expect(cfg.ad_account_ids).toEqual(['2'])
    expect('ad_account_id' in cfg).toBe(false)
    expect(writes.filter((w) => w.op === 'delete').map((w) => [w.table, ...w.filters])).toEqual([
      ['ad_spend_daily', 'in:ad_account_id=1'],
      ['ad_campaigns', 'in:ad_account_id=1'],
      ['ad_spend_daily', 'is:ad_account_id=null'],
    ])
  })
  it('allows an empty list and refuses an account that was not granted', async () => {
    const { db } = fakeDb({ id: 'i', kind: 'tiktok_ads', config: { accounts } })
    expect(await selectAdAccounts(db, 'a', 'i', [])).toBe(true)
    expect(await selectAdAccounts(db, 'a', 'i', ['1', '999'])).toBe(false)
  })
  it('refuses a Meta connection', async () => {
    const { db } = fakeDb({ id: 'i', kind: 'meta_ads', config: { accounts } })
    expect(await selectAdAccounts(db, 'a', 'i', ['1'])).toBe(false)
  })
})
