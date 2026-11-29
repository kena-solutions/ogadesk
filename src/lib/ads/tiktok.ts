import { AdsApiError, num, str, type AdSpendRow, type FetchWindow, type Fetcher } from './types'

// TikTok Business API: integrated report, ad level, one row per ad per day. Auth is the Access-Token header.
const BASE = 'https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/'
const MAX_PAGES = 40

export async function fetchTiktokSpend(accessToken: string, advertiserId: string, win: FetchWindow, currency: string | null, f: Fetcher = fetch): Promise<AdSpendRow[]> {
  const out: AdSpendRow[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const qs = new URLSearchParams({
      advertiser_id: advertiserId,
      report_type: 'BASIC',
      data_level: 'AUCTION_AD',
      dimensions: JSON.stringify(['ad_id', 'stat_time_day']),
      metrics: JSON.stringify(['spend', 'impressions', 'clicks', 'ad_name', 'campaign_id', 'campaign_name', 'adgroup_id']),
      start_date: win.since,
      end_date: win.until,
      page: String(page),
      page_size: '1000',
    })
    const res = await f(`${BASE}?${qs}`, { headers: { 'Access-Token': accessToken }, signal: AbortSignal.timeout(20_000) })
    const j = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: { list?: { dimensions?: Record<string, unknown>; metrics?: Record<string, unknown> }[]; page_info?: { total_page?: number } } } | null
    if (!res.ok || (j?.code !== undefined && j.code !== 0)) throw new AdsApiError(`TikTok: ${j?.message ?? `HTTP ${res.status}`}`, res.status, j?.code === 40105 || j?.code === 40104 || res.status === 401)
    for (const r of j?.data?.list ?? []) {
      const adId = str(r.dimensions?.ad_id)
      const day = str(r.dimensions?.stat_time_day)?.slice(0, 10)
      if (!adId || !day) continue
      const m = r.metrics ?? {}
      out.push({ day, campaign_id: str(m.campaign_id), campaign_name: str(m.campaign_name), adset_id: str(m.adgroup_id), ad_id: adId, ad_name: str(m.ad_name), spend: num(m.spend), currency, impressions: num(m.impressions), clicks: num(m.clicks) })
    }
    if (page >= (j?.data?.page_info?.total_page ?? 1)) break
  }
  return out
}
