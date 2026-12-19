import { beforeAll, describe, expect, it, vi } from 'vitest'

import { encrypt } from '@/lib/whatsapp/encryption'
import { syncAdsIntegration } from './run-sync'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const row = { day: '2026-12-01', ad_id: 'x', spend: '5', date_start: '2026-12-01' }

beforeAll(() => {
  process.env.ENCRYPTION_KEY ??= 'a'.repeat(64)
})

/** Just enough of the client: links to read, and a record of every write. */
function fakeDb(links: { ad_account_id: string }[]) {
  const writes: { table: string; op: string; value: unknown }[] = []
  const chain = (result: unknown) => {
    const q = { eq: () => q, then: (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok) }
    return q
  }
  const db = {
    from: (table: string) => ({
      select: () => chain({ data: links }),
      update: (value: unknown) => (writes.push({ table, op: 'update', value }), chain({ error: null })),
      insert: (value: unknown) => (writes.push({ table, op: 'insert', value }), Promise.resolve({ error: null })),
      upsert: (value: unknown) => (writes.push({ table, op: 'upsert', value }), Promise.resolve({ error: null })),
    }),
  }
  return { db: db as never, writes }
}

const integration = () => ({
  id: 'i',
  account_id: 'a',
  kind: 'meta_ads' as const,
  config: { accounts: [{ id: 'act_1', name: 'Naira', currency: 'NGN' }, { id: 'act_2', name: 'Dollar', currency: 'USD' }] },
  secrets: encrypt(JSON.stringify({ access_token: 't' })),
  last_ok_at: null,
})

describe('syncing several ad accounts', () => {
  it('keeps the accounts that work when one fails', async () => {
    const { db, writes } = fakeDb([{ ad_account_id: 'act_1' }, { ad_account_id: 'act_2' }, { ad_account_id: 'act_1' }])
    const f = vi.fn(async (url: string) => (url.includes('act_1') ? json({ data: [row] }) : json({ error: { message: 'No permission', code: 200 } }, 403)))
    const r = await syncAdsIntegration(db, integration(), f as never)
    expect(r).toEqual({ error: 'Dollar: Meta: No permission' })
    expect(f).toHaveBeenCalledTimes(2)
    const saved = writes.find((w) => w.table === 'ad_spend_daily')!.value as { ad_account_id: string }[]
    expect(saved).toHaveLength(1)
    expect(saved[0].ad_account_id).toBe('act_1')
    expect(writes.some((w) => (w.value as { status?: string }).status === 'needs_reauth')).toBe(false)
  })
  it('asks to reconnect when the sign-in has expired', async () => {
    const { db, writes } = fakeDb([{ ad_account_id: 'act_1' }, { ad_account_id: 'act_2' }])
    const f = vi.fn(async () => json({ error: { message: 'Session expired', code: 190 } }, 400))
    await syncAdsIntegration(db, integration(), f as never)
    expect(f).toHaveBeenCalledTimes(1)
    expect(writes.some((w) => (w.value as { status?: string }).status === 'needs_reauth')).toBe(true)
  })
})
