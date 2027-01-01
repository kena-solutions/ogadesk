import { AdsApiError, adStatus, num, str, type AdDay, type AdSpendRow, type FetchWindow, type Fetcher, type PlatformAd, type PlatformCampaign } from './types'

// Meta Marketing API: spend, campaigns and ads of an ad account (act_<id>). Lists page through `paging.next`.
// Reading needs ads_read, switching on or off ads_management. Spend is in the account currency's main unit, as a string.
export const META_GRAPH_VERSION = 'v25.0'
const MAX_PAGES = 40

const GRAPH = `https://graph.facebook.com/${META_GRAPH_VERSION}`
const actId = (adAccountId: string) => (adAccountId.startsWith('act_') ? adAccountId : `act_${adAccountId}`)
// Without this filter Meta leaves archived campaigns, ad sets and ads out. DELETED ones are left out on purpose.
const STATUSES = ['ACTIVE', 'PAUSED', 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO', 'CAMPAIGN_PAUSED', 'ARCHIVED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES']
const PROBLEMS = ['DISAPPROVED', 'WITH_ISSUES', 'PENDING_BILLING_INFO']

type Json = Record<string, unknown>
type MetaError = { message?: string; code?: number }

const metaError = (res: Response, error: MetaError | undefined) =>
  new AdsApiError(`Meta: ${error?.message ?? `HTTP ${res.status}`}`, res.status, res.status === 401 || error?.code === 190)

/** Every row of a Graph list. */
async function metaRows(path: string, params: Record<string, string>, accessToken: string, f: Fetcher): Promise<Json[]> {
  let url: string | null = `${GRAPH}/${path}?${new URLSearchParams({ limit: '500', ...params, access_token: accessToken })}`
  const out: Json[] = []
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res: Response = await f(url, { signal: AbortSignal.timeout(20_000) })
    const j = (await res.json().catch(() => null)) as { data?: Json[]; paging?: { next?: string }; error?: MetaError } | null
    if (!res.ok || j?.error) throw metaError(res, j?.error)
    out.push(...(j?.data ?? []))
    url = j?.paging?.next ?? null
  }
  return out
}

async function metaObject(path: string, params: Record<string, string>, accessToken: string, f: Fetcher): Promise<Json> {
  const res = await f(`${GRAPH}/${path}?${new URLSearchParams({ ...params, access_token: accessToken })}`, { signal: AbortSignal.timeout(20_000) })
  const j = (await res.json().catch(() => null)) as (Json & { error?: MetaError }) | null
  if (!res.ok || !j || j.error) throw metaError(res, j?.error)
  return j
}

export async function fetchMetaSpend(accessToken: string, adAccountId: string, win: FetchWindow, f: Fetcher = fetch): Promise<AdSpendRow[]> {
  const rows = await metaRows(
    `${actId(adAccountId)}/insights`,
    {
      level: 'ad',
      time_increment: '1',
      time_range: JSON.stringify({ since: win.since, until: win.until }),
      fields: 'ad_id,ad_name,adset_id,campaign_id,campaign_name,spend,impressions,clicks,account_currency,date_start',
    },
    accessToken,
    f,
  )
  return rows.flatMap((r) => {
    const adId = str(r.ad_id)
    const day = str(r.date_start)
    if (!adId || !day) return []
    return [{ day, campaign_id: str(r.campaign_id), campaign_name: str(r.campaign_name), adset_id: str(r.adset_id), ad_id: adId, ad_name: str(r.ad_name), spend: num(r.spend), currency: str(r.account_currency), impressions: num(r.impressions), clicks: num(r.clicks) }]
  })
}

/** All-time totals per ad (Meta keeps about 37 months). */
async function lifetimeByAd(path: string, accessToken: string, f: Fetcher): Promise<Json[]> {
  const params = { level: 'ad', date_preset: 'maximum', fields: 'ad_id,campaign_id,spend,impressions,clicks' }
  try {
    // Archived ads only count when asked for.
    return await metaRows(path, { ...params, filtering: JSON.stringify([{ field: 'ad.effective_status', operator: 'IN', value: STATUSES }]) }, accessToken, f)
  } catch (e) {
    if (e instanceof AdsApiError && e.authFailed) throw e
    return metaRows(path, params, accessToken, f)
  }
}

/** An ad set with no end date reports none, or a date in 1970. */
const endTime = (v: unknown) => {
  const s = str(v)
  return s && Date.parse(s) > Date.parse('2000-01-01') ? new Date(s).toISOString() : null
}
const isoOrNull = (v: unknown) => {
  const s = str(v)
  return s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : null
}

export async function fetchMetaCampaigns(accessToken: string, adAccountId: string, f: Fetcher = fetch, now: number = Date.now()): Promise<PlatformCampaign[]> {
  const id = actId(adAccountId)
  const effective_status = JSON.stringify(STATUSES)
  const campaigns = await metaRows(`${id}/campaigns`, { fields: 'id,name,status,effective_status,objective,start_time,stop_time', effective_status }, accessToken, f)
  if (!campaigns.length) return []
  // A campaign is over when every one of its ad sets is past its end date.
  const adsets = await metaRows(`${id}/adsets`, { fields: 'campaign_id,end_time', effective_status }, accessToken, f)
  const ends = new Map<string, (string | null)[]>()
  for (const a of adsets) {
    const key = String(a.campaign_id)
    ends.set(key, [...(ends.get(key) ?? []), endTime(a.end_time)])
  }
  const totals = new Map<string, { ad_ids: string[]; spend: number; impressions: number; clicks: number }>()
  for (const r of await lifetimeByAd(`${id}/insights`, accessToken, f)) {
    const key = String(r.campaign_id)
    const t = totals.get(key) ?? { ad_ids: [], spend: 0, impressions: 0, clicks: 0 }
    const adId = str(r.ad_id)
    if (adId) t.ad_ids.push(adId)
    t.spend += num(r.spend)
    t.impressions += num(r.impressions)
    t.clicks += num(r.clicks)
    totals.set(key, t)
  }
  return campaigns.flatMap((c) => {
    const campaignId = str(c.id)
    if (!campaignId) return []
    const own = ends.get(campaignId)
    const ends_at = own?.length ? (own.every(Boolean) ? (own as string[]).sort().at(-1)! : null) : endTime(c.stop_time)
    const effective = str(c.effective_status)
    const switchedOn = c.status === 'ACTIVE'
    const t = totals.get(campaignId)
    return [
      {
        campaign_id: campaignId,
        name: str(c.name) ?? campaignId,
        status: adStatus({ gone: effective === 'ARCHIVED' || effective === 'DELETED', endsAt: ends_at, problem: PROBLEMS.includes(effective ?? ''), switchedOn }, now),
        switched_on: switchedOn,
        platform_status: effective,
        objective: str(c.objective),
        starts_at: isoOrNull(c.start_time),
        ends_at,
        ad_ids: t?.ad_ids ?? [],
        spend: Math.round((t?.spend ?? 0) * 10000) / 10000,
        impressions: t?.impressions ?? 0,
        clicks: t?.clicks ?? 0,
      },
    ]
  })
}

// ---------- Single campaign / ad, read when its page is opened ----------

const AD_FIELDS = 'id,name,status,effective_status,campaign_id,created_time,creative{thumbnail_url,image_url,title,body,object_story_spec}'

type Story = { link_data?: Json; video_data?: Json; photo_data?: Json }

function toAd(a: Json, stats: { spend: number; impressions: number; clicks: number }): PlatformAd {
  const creative = (a.creative ?? {}) as Json & { object_story_spec?: Story }
  const story = creative.object_story_spec ?? {}
  const link = story.link_data ?? {}
  const video = story.video_data ?? {}
  const effective = str(a.effective_status)
  const switchedOn = a.status === 'ACTIVE'
  return {
    ad_id: String(a.id),
    campaign_id: str(a.campaign_id),
    name: str(a.name) ?? String(a.id),
    status: adStatus({ gone: effective === 'ARCHIVED' || effective === 'DELETED', problem: PROBLEMS.includes(effective ?? ''), switchedOn: effective === 'ACTIVE' }),
    switched_on: switchedOn,
    platform_status: effective,
    image: str(creative.image_url) ?? str(video.image_url) ?? str(link.picture) ?? str(story.photo_data?.url) ?? str(creative.thumbnail_url),
    title: str(creative.title) ?? str(link.name) ?? str(video.title),
    text: str(creative.body) ?? str(link.message) ?? str(video.message) ?? str(story.photo_data?.caption),
    created_at: isoOrNull(a.created_time),
    ...stats,
  }
}

const NO_STATS = { spend: 0, impressions: 0, clicks: 0 }

export async function fetchMetaCampaignAds(accessToken: string, campaignId: string, f: Fetcher = fetch): Promise<PlatformAd[]> {
  const [ads, rows] = await Promise.all([
    metaRows(`${campaignId}/ads`, { fields: AD_FIELDS, effective_status: JSON.stringify(STATUSES), limit: '100' }, accessToken, f),
    lifetimeByAd(`${campaignId}/insights`, accessToken, f),
  ])
  const stats = new Map(rows.map((r) => [String(r.ad_id), { spend: num(r.spend), impressions: num(r.impressions), clicks: num(r.clicks) }]))
  return ads.map((a) => toAd(a, stats.get(String(a.id)) ?? NO_STATS))
}

/** One ad and its day-by-day numbers since it started. */
export async function fetchMetaAd(accessToken: string, adId: string, f: Fetcher = fetch): Promise<{ ad: PlatformAd; daily: AdDay[] }> {
  const [node, rows] = await Promise.all([
    metaObject(adId, { fields: AD_FIELDS }, accessToken, f),
    metaRows(`${adId}/insights`, { date_preset: 'maximum', time_increment: '1', fields: 'spend,impressions,clicks,date_start' }, accessToken, f),
  ])
  const daily = rows.flatMap((r) => {
    const day = str(r.date_start)
    return day ? [{ day, spend: num(r.spend), impressions: num(r.impressions), clicks: num(r.clicks) }] : []
  })
  const total = daily.reduce((t, d) => ({ spend: t.spend + d.spend, impressions: t.impressions + d.impressions, clicks: t.clicks + d.clicks }), NO_STATS)
  return { ad: toAd(node, total), daily: daily.sort((a, b) => a.day.localeCompare(b.day)) }
}
