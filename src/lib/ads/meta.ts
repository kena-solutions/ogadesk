import { AdsApiError, num, str, type AdSpendRow, type FetchWindow, type Fetcher } from './types'

// Meta Marketing API: daily insights per ad for one ad account (act_<id>). Pages through `paging.next`.
// Token needs ads_read. Spend is returned in the account currency's main unit as a string.
export const META_GRAPH_VERSION = 'v21.0'
const MAX_PAGES = 40

export async function fetchMetaSpend(accessToken: string, adAccountId: string, win: FetchWindow, f: Fetcher = fetch): Promise<AdSpendRow[]> {
  const id = adAccountId.startsWith('act_') ? adAccountId : `act_${adAccountId}`
  const qs = new URLSearchParams({
    level: 'ad',
    time_increment: '1',
    time_range: JSON.stringify({ since: win.since, until: win.until }),
    fields: 'ad_id,ad_name,adset_id,campaign_id,campaign_name,spend,impressions,clicks,account_currency,date_start',
    limit: '500',
    access_token: accessToken,
  })
  let url: string | null = `https://graph.facebook.com/${META_GRAPH_VERSION}/${id}/insights?${qs}`
  const out: AdSpendRow[] = []
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res: Response = await f(url, { signal: AbortSignal.timeout(20_000) })
    const j = (await res.json().catch(() => null)) as { data?: Record<string, unknown>[]; paging?: { next?: string }; error?: { message?: string; code?: number } } | null
    if (!res.ok || j?.error) throw new AdsApiError(`Meta: ${j?.error?.message ?? `HTTP ${res.status}`}`, res.status, res.status === 401 || j?.error?.code === 190)
    for (const r of j?.data ?? []) {
      const adId = str(r.ad_id)
      const day = str(r.date_start)
      if (!adId || !day) continue
      out.push({ day, campaign_id: str(r.campaign_id), campaign_name: str(r.campaign_name), adset_id: str(r.adset_id), ad_id: adId, ad_name: str(r.ad_name), spend: num(r.spend), currency: str(r.account_currency), impressions: num(r.impressions), clicks: num(r.clicks) })
    }
    url = j?.paging?.next ?? null
  }
  return out
}
