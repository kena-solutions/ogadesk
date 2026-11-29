import { describe, expect, it, vi } from 'vitest'

import { fetchGoogleSpend } from './google'
import { fetchMetaSpend } from './meta'
import { syncWindow } from './sync'
import { fetchTiktokSpend } from './tiktok'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const win = { since: '2026-11-01', until: '2026-11-02' }

describe('ads fetchers', () => {
  it('meta: maps insights rows and follows paging', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ data: [{ ad_id: '1', ad_name: 'A', campaign_id: 'c', campaign_name: 'C', adset_id: 's', spend: '12.50', impressions: '100', clicks: '4', account_currency: 'NGN', date_start: '2026-11-01' }], paging: { next: 'https://graph.facebook.com/next' } }))
      .mockResolvedValueOnce(json({ data: [{ ad_id: '2', spend: '1', date_start: '2026-11-02' }] }))
    const rows = await fetchMetaSpend('tok', '123', win, f as never)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ ad_id: '1', spend: 12.5, impressions: 100, clicks: 4, currency: 'NGN', day: '2026-11-01' })
    expect(String(f.mock.calls[0][0])).toContain('/act_123/insights')
  })
  it('meta: a token error is flagged as an auth failure', async () => {
    const f = vi.fn().mockResolvedValue(json({ error: { message: 'Invalid OAuth access token', code: 190 } }, 400))
    await expect(fetchMetaSpend('bad', '1', win, f as never)).rejects.toMatchObject({ authFailed: true })
  })
  it('tiktok: maps ad/day rows and stops at the last page', async () => {
    const f = vi.fn().mockResolvedValue(json({ code: 0, data: { list: [{ dimensions: { ad_id: '9', stat_time_day: '2026-11-01 00:00:00' }, metrics: { spend: '3.2', impressions: '50', clicks: '2', ad_name: 'T', campaign_id: 'c1', campaign_name: 'Camp', adgroup_id: 'g' } }], page_info: { total_page: 1 } } }))
    const rows = await fetchTiktokSpend('tok', 'adv', win, 'USD', f as never)
    expect(rows).toEqual([{ day: '2026-11-01', campaign_id: 'c1', campaign_name: 'Camp', adset_id: 'g', ad_id: '9', ad_name: 'T', spend: 3.2, currency: 'USD', impressions: 50, clicks: 2 }])
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('google: converts micros and sends the developer token', async () => {
    const f = vi.fn().mockResolvedValue(json([{ results: [{ campaign: { id: '5', name: 'G' }, adGroup: { id: '6' }, adGroupAd: { ad: { id: '7', name: 'Ad' } }, segments: { date: '2026-11-01' }, metrics: { costMicros: '2500000', impressions: '10', clicks: '1' } }] }]))
    const rows = await fetchGoogleSpend('tok', 'dev', '123-456-7890', win, 'USD', { loginCustomerId: '111-222-3333' }, f as never)
    expect(rows[0]).toMatchObject({ ad_id: '7', spend: 2.5, campaign_id: '5', adset_id: '6' })
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toContain('/customers/1234567890/')
    expect((init as RequestInit).headers).toMatchObject({ 'developer-token': 'dev', 'login-customer-id': '1112223333' })
  })
  it('syncWindow covers the last N days inclusive', () => {
    expect(syncWindow(3, new Date('2026-11-10T12:00:00Z'))).toEqual({ since: '2026-11-08', until: '2026-11-10' })
  })
})
