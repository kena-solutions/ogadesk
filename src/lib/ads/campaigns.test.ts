import { describe, expect, it, vi } from 'vitest'

import { fetchMetaAd, fetchMetaCampaigns } from './meta'
import { fetchTiktokCampaigns } from './tiktok'
import { adStatus } from './types'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const NOW = Date.parse('2027-01-01T00:00:00Z')

describe('adStatus', () => {
  it('calls a switched-on campaign past its end date ended', () => {
    expect(adStatus({ switchedOn: true, endsAt: '2026-03-07T00:00:00Z' }, NOW)).toBe('ended')
    expect(adStatus({ switchedOn: true, endsAt: '2027-03-07T00:00:00Z' }, NOW)).toBe('live')
    expect(adStatus({ switchedOn: true }, NOW)).toBe('live')
    expect(adStatus({ switchedOn: false }, NOW)).toBe('paused')
    expect(adStatus({ switchedOn: true, problem: true }, NOW)).toBe('issue')
    expect(adStatus({ switchedOn: true, gone: true }, NOW)).toBe('ended')
  })
})

/** Answers each Meta endpoint from a table. */
function meta(parts: { campaigns: unknown[]; adsets?: unknown[]; insights?: unknown[] }) {
  return vi.fn(async (url: string) => {
    const path = new URL(url).pathname
    if (path.endsWith('/campaigns')) return json({ data: parts.campaigns })
    if (path.endsWith('/adsets')) return json({ data: parts.adsets ?? [] })
    return json({ data: parts.insights ?? [] })
  })
}

describe('fetchMetaCampaigns', () => {
  it('reads archived campaigns, ends from the ad sets, and adds up all-time numbers per campaign', async () => {
    const f = meta({
      campaigns: [
        { id: '1', name: 'Gym', status: 'ACTIVE', effective_status: 'ACTIVE' },
        { id: '2', name: 'Website', status: 'PAUSED', effective_status: 'PAUSED', stop_time: '2026-01-01T00:00:00+0000' },
        { id: '3', name: 'Old', status: 'PAUSED', effective_status: 'ARCHIVED' },
      ],
      adsets: [
        { campaign_id: '1', end_time: '2026-03-07T00:00:00+0000' },
        { campaign_id: '2', end_time: '2026-01-01T00:00:00+0000' },
        { campaign_id: '2' }, // still open-ended
      ],
      insights: [
        { campaign_id: '1', ad_id: '11', spend: '10.5', impressions: '100', clicks: '5' },
        { campaign_id: '1', ad_id: '12', spend: '4.5', impressions: '50', clicks: '1' },
      ],
    })
    const [gym, website, old] = await fetchMetaCampaigns('t', '99', f as never, NOW)
    expect(gym).toMatchObject({ status: 'ended', switched_on: true, ad_ids: ['11', '12'], spend: 15, impressions: 150, clicks: 6 })
    expect(website).toMatchObject({ status: 'paused', switched_on: false, ends_at: null, spend: 0, ad_ids: [] })
    expect(old.status).toBe('ended')
    const first = new URL(String(f.mock.calls[0][0]))
    expect(first.pathname).toContain('act_99/campaigns')
    expect(JSON.parse(first.searchParams.get('effective_status')!)).toContain('ARCHIVED')
    expect(f.mock.calls.some((c) => new URL(String(c[0])).searchParams.get('date_preset') === 'maximum')).toBe(true)
  })

  it('reads the totals without the filter when Meta refuses it', async () => {
    const f = vi.fn(async (url: string) => {
      const u = new URL(url)
      if (u.pathname.endsWith('/campaigns')) return json({ data: [{ id: '1', name: 'A', status: 'ACTIVE' }] })
      if (u.pathname.endsWith('/adsets')) return json({ data: [] })
      if (u.searchParams.has('filtering')) return json({ error: { message: 'Bad filter', code: 100 } }, 400)
      return json({ data: [{ campaign_id: '1', ad_id: '11', spend: '3' }] })
    })
    expect((await fetchMetaCampaigns('t', 'act_1', f as never, NOW))[0].spend).toBe(3)
  })

  it('asks for nothing else when there are no campaigns', async () => {
    const f = meta({ campaigns: [] })
    expect(await fetchMetaCampaigns('t', '1', f as never, NOW)).toEqual([])
    expect(f).toHaveBeenCalledTimes(1)
  })
})

describe('fetchMetaAd', () => {
  it('reads the words and picture wherever the creative keeps them, and totals the days', async () => {
    const f = vi.fn(async (url: string) =>
      new URL(url).pathname.endsWith('/insights')
        ? json({ data: [{ date_start: '2026-03-02', spend: '2', impressions: '20', clicks: '1' }, { date_start: '2026-03-01', spend: '1', impressions: '10', clicks: '0' }] })
        : json({ id: '11', name: 'Video 1', status: 'ACTIVE', effective_status: 'ACTIVE', campaign_id: '1', creative: { thumbnail_url: 'https://x/t.jpg', object_story_spec: { video_data: { message: 'Join us', title: 'Gym', image_url: 'https://x/i.jpg' } } } }),
    )
    const { ad, daily } = await fetchMetaAd('t', '11', f as never)
    expect(ad).toMatchObject({ campaign_id: '1', title: 'Gym', text: 'Join us', image: 'https://x/i.jpg', spend: 3, impressions: 30, clicks: 1 })
    expect(daily.map((d) => d.day)).toEqual(['2026-03-01', '2026-03-02'])
  })
})

describe('fetchTiktokCampaigns', () => {
  it('reads the switch, the schedule end and lifetime numbers', async () => {
    const page = (list: unknown[]) => json({ code: 0, data: { list, page_info: { total_page: 1 } } })
    const f = vi.fn(async (url: string) => {
      if (url.includes('/campaign/get/')) return page([{ campaign_id: '7', campaign_name: 'Sale', operation_status: 'ENABLE', secondary_status: 'CAMPAIGN_STATUS_ENABLE' }])
      if (url.includes('/adgroup/get/')) return page([{ campaign_id: '7', schedule_type: 'SCHEDULE_START_END', schedule_end_time: '2026-02-01 00:00:00' }])
      expect(url).toContain('query_lifetime=true')
      return page([{ dimensions: { ad_id: '70' }, metrics: { campaign_id: '7', spend: '12', impressions: '300', clicks: '9' } }])
    })
    expect((await fetchTiktokCampaigns('t', '1', f as never, NOW))[0]).toMatchObject({ status: 'ended', switched_on: true, ad_ids: ['70'], spend: 12, clicks: 9, ends_at: '2026-02-01T00:00:00.000Z' })
  })
})
