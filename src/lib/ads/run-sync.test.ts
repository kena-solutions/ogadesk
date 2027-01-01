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
    const q = { eq: () => q, lt: () => q, in: () => q, then: (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok) }
    return q
  }
  const db = {
    from: (table: string) => ({
      select: () => chain({ data: links }),
      update: (value: unknown) => (writes.push({ table, op: 'update', value }), chain({ error: null })),
      insert: (value: unknown) => (writes.push({ table, op: 'insert', value }), Promise.resolve({ error: null })),
      upsert: (value: unknown) => (writes.push({ table, op: 'upsert', value }), Promise.resolve({ error: null })),
      delete: () => chain({ error: null }),
    }),
  }
  return { db: db as never, writes }
}

/** Requests for the daily spend rows (the campaign list is asked for separately). */
const spendCalls = (f: { mock: { calls: unknown[][] } }) => f.mock.calls.filter((c) => /time_increment|stat_time_day/.test(String(c[0]))).length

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
    expect(spendCalls(f)).toBe(2)
    // The account that failed is not asked for its campaigns as well.
    expect(f.mock.calls.filter((c) => String(c[0]).includes('/campaigns')).map((c) => String(c[0]).match(/act_\d+/)![0])).toEqual(['act_1'])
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

describe('syncing several TikTok ad accounts', () => {
  const tiktok = (ids: string[]) => ({
    id: 'i',
    account_id: 'a',
    kind: 'tiktok_ads' as const,
    config: { accounts: [{ id: '111', name: 'One', currency: 'NGN' }, { id: '222', name: 'Two', currency: 'USD' }], ad_account_ids: ids },
    secrets: encrypt(JSON.stringify({ access_token: 't' })),
    last_ok_at: null,
  })
  const report = (adId: string) => ({ code: 0, data: { list: [{ dimensions: { ad_id: adId, stat_time_day: '2026-12-01 00:00:00' }, metrics: { spend: '5' } }], page_info: { total_page: 1 } } })

  it('pulls every ticked account and tags each row with its account', async () => {
    const { db, writes } = fakeDb([])
    const f = vi.fn(async (url: string) => json(report(url.includes('advertiser_id=111') ? 'ad1' : 'ad2')))
    const r = await syncAdsIntegration(db, tiktok(['111', '222']), f as never)
    expect(r).toEqual({ rows: 2 })
    expect(spendCalls(f)).toBe(2)
    const saved = writes.find((w) => w.table === 'ad_spend_daily')!.value as { ad_id: string; ad_account_id: string; currency: string }[]
    expect(saved.map((x) => [x.ad_id, x.ad_account_id, x.currency])).toEqual([['ad1', '111', 'NGN'], ['ad2', '222', 'USD']])
  })
  it('keeps the account that works when the other fails', async () => {
    const { db, writes } = fakeDb([])
    const f = vi.fn(async (url: string) => (url.includes('advertiser_id=111') ? json(report('ad1')) : json({ code: 40001, message: 'No permission' }, 200)))
    const r = await syncAdsIntegration(db, tiktok(['111', '222']), f as never)
    expect(r).toEqual({ error: 'Two: TikTok: No permission' })
    expect((writes.find((w) => w.table === 'ad_spend_daily')!.value as unknown[]).length).toBe(1)
  })
  it('still reads the single account older connections stored', async () => {
    const { db } = fakeDb([])
    const f = vi.fn(async () => json(report('ad1')))
    const legacy = { ...tiktok([]), config: { accounts: [{ id: '111', name: 'One', currency: 'NGN' }], ad_account_id: '111' } }
    expect(await syncAdsIntegration(db, legacy, f as never)).toEqual({ rows: 1 })
  })
  it('asks to choose when none is ticked', async () => {
    const { db } = fakeDb([])
    expect(await syncAdsIntegration(db, tiktok([]), vi.fn() as never)).toEqual({ error: 'Choose at least one ad account first.' })
  })
})


describe('a campaign list that cannot be read', () => {
  it('keeps the spend and says so', async () => {
    const { db, writes } = fakeDb([{ ad_account_id: 'act_1' }])
    const f = vi.fn(async (url: string) => (url.includes('/campaigns') ? json({ error: { message: 'Too much data', code: 1 } }, 500) : json({ data: [row] })))
    expect(await syncAdsIntegration(db, integration(), f as never)).toEqual({ error: 'Campaign list: Meta: Too much data' })
    expect(writes.some((w) => w.table === 'ad_spend_daily')).toBe(true)
  })
})
