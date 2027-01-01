import { AdsApiError, adStatus, num, str, type AdSpendRow, type FetchWindow, type Fetcher, type PlatformAd, type PlatformCampaign } from './types'

// TikTok Business API: integrated report, ad level, one row per ad per day. Auth is the Access-Token header.
const API = 'https://business-api.tiktok.com/open_api/v1.3'
const BASE = `${API}/report/integrated/get/`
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

type Json = Record<string, unknown>

/** Every item of a TikTok list endpoint. Array and object parameters are sent as JSON. */
async function tiktokList(path: string, params: Record<string, unknown>, accessToken: string, f: Fetcher): Promise<Json[]> {
  const out: Json[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const qs = new URLSearchParams({ page: String(page), page_size: '1000' })
    for (const [k, v] of Object.entries(params)) qs.set(k, typeof v === 'string' ? v : JSON.stringify(v))
    const res = await f(`${API}/${path}?${qs}`, { headers: { 'Access-Token': accessToken }, signal: AbortSignal.timeout(20_000) })
    const j = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: { list?: Json[]; page_info?: { total_page?: number } } } | null
    if (!res.ok || (j?.code !== undefined && j.code !== 0)) throw new AdsApiError(`TikTok: ${j?.message ?? `HTTP ${res.status}`}`, res.status, j?.code === 40105 || j?.code === 40104 || res.status === 401)
    out.push(...(j?.data?.list ?? []))
    if (page >= (j?.data?.page_info?.total_page ?? 1)) break
  }
  return out
}

interface Totals {
  campaign_id: string | null
  spend: number
  impressions: number
  clicks: number
}

/** All-time totals per ad. */
async function lifetimeByAd(accessToken: string, advertiserId: string, f: Fetcher): Promise<Map<string, Totals>> {
  const rows = (await tiktokList(
    'report/integrated/get/',
    { advertiser_id: advertiserId, report_type: 'BASIC', data_level: 'AUCTION_AD', dimensions: ['ad_id'], metrics: ['spend', 'impressions', 'clicks', 'campaign_id'], query_lifetime: 'true' },
    accessToken,
    f,
  )) as { dimensions?: Json; metrics?: Json }[]
  return new Map(
    rows.flatMap((r) => {
      const adId = str(r.dimensions?.ad_id)
      return adId ? [[adId, { campaign_id: str(r.metrics?.campaign_id), spend: num(r.metrics?.spend), impressions: num(r.metrics?.impressions), clicks: num(r.metrics?.clicks) }] as const] : []
    }),
  )
}

/** TikTok times are "YYYY-MM-DD HH:MM:SS" in UTC. */
const utc = (v: unknown) => {
  const s = str(v)
  const ms = s ? Date.parse(`${s.replace(' ', 'T')}Z`) : NaN
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

const flags = (r: Json) => {
  const secondary = str(r.secondary_status) ?? ''
  return { gone: secondary.includes('DELETE'), problem: secondary.includes('DENY'), switchedOn: r.operation_status === 'ENABLE' }
}

export async function fetchTiktokCampaigns(accessToken: string, advertiserId: string, f: Fetcher = fetch, now: number = Date.now()): Promise<PlatformCampaign[]> {
  const campaigns = await tiktokList('campaign/get/', { advertiser_id: advertiserId }, accessToken, f)
  if (!campaigns.length) return []
  // End dates live on ad groups. Without them a finished campaign just keeps its switch position.
  const groups = await tiktokList('adgroup/get/', { advertiser_id: advertiserId }, accessToken, f).catch(() => [] as Json[])
  const ends = new Map<string, (string | null)[]>()
  for (const g of groups) {
    const key = String(g.campaign_id)
    ends.set(key, [...(ends.get(key) ?? []), g.schedule_type === 'SCHEDULE_START_END' ? utc(g.schedule_end_time) : null])
  }
  const byAd = await lifetimeByAd(accessToken, advertiserId, f)
  return campaigns.flatMap((c) => {
    const campaignId = str(c.campaign_id)
    if (!campaignId) return []
    const own = ends.get(campaignId)
    const ends_at = own?.length && own.every(Boolean) ? (own as string[]).sort().at(-1)! : null
    const ads = [...byAd].filter(([, t]) => t.campaign_id === campaignId)
    const state = flags(c)
    return [
      {
        campaign_id: campaignId,
        name: str(c.campaign_name) ?? campaignId,
        status: adStatus({ ...state, endsAt: ends_at }, now),
        switched_on: state.switchedOn,
        platform_status: str(c.secondary_status) ?? str(c.operation_status),
        objective: str(c.objective_type),
        starts_at: utc(c.create_time),
        ends_at,
        ad_ids: ads.map(([id]) => id),
        spend: Math.round(ads.reduce((n, [, t]) => n + t.spend, 0) * 10000) / 10000,
        impressions: ads.reduce((n, [, t]) => n + t.impressions, 0),
        clicks: ads.reduce((n, [, t]) => n + t.clicks, 0),
      },
    ]
  })
}

/** Ads of one campaign, or one ad. No creative preview. */
export async function fetchTiktokAds(accessToken: string, advertiserId: string, only: { campaignId: string } | { adId: string }, f: Fetcher = fetch): Promise<PlatformAd[]> {
  const filtering = 'adId' in only ? { ad_ids: [only.adId] } : { campaign_ids: [only.campaignId] }
  const [ads, byAd] = await Promise.all([
    tiktokList('ad/get/', { advertiser_id: advertiserId, filtering }, accessToken, f),
    lifetimeByAd(accessToken, advertiserId, f),
  ])
  return ads.flatMap((a) => {
    const adId = str(a.ad_id)
    if (!adId) return []
    const state = flags(a)
    const t = byAd.get(adId)
    return [
      {
        ad_id: adId,
        campaign_id: str(a.campaign_id),
        name: str(a.ad_name) ?? adId,
        status: adStatus(state),
        switched_on: state.switchedOn,
        platform_status: str(a.secondary_status) ?? str(a.operation_status),
        image: null,
        title: null,
        text: str(a.ad_text),
        created_at: utc(a.create_time),
        spend: t?.spend ?? 0,
        impressions: t?.impressions ?? 0,
        clicks: t?.clicks ?? 0,
      },
    ]
  })
}
