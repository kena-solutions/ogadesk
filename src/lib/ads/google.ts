import { AdsApiError, num, str, type AdSpendRow, type FetchWindow, type Fetcher } from './types'

// Google Ads API: searchStream over ad_group_ad with segments.date. cost_micros / 1,000,000 = main currency unit.
// Needs the platform's developer token plus the user's OAuth access token (adwords scope). A manager (MCC) account
// is passed as login-customer-id.
interface GoogleRow {
  campaign?: { id?: unknown; name?: unknown }
  adGroup?: { id?: unknown }
  adGroupAd?: { ad?: { id?: unknown; name?: unknown } }
  segments?: { date?: unknown }
  metrics?: { costMicros?: unknown; impressions?: unknown; clicks?: unknown }
}

export const GOOGLE_ADS_VERSION = 'v18'

export async function fetchGoogleSpend(
  accessToken: string,
  developerToken: string,
  customerId: string,
  win: FetchWindow,
  currency: string | null,
  opts: { loginCustomerId?: string } = {},
  f: Fetcher = fetch,
): Promise<AdSpendRow[]> {
  const cid = customerId.replace(/-/g, '')
  const query =
    'SELECT campaign.id, campaign.name, ad_group.id, ad_group_ad.ad.id, ad_group_ad.ad.name, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks ' +
    `FROM ad_group_ad WHERE segments.date BETWEEN '${win.since}' AND '${win.until}'`
  const res = await f(`https://googleads.googleapis.com/${GOOGLE_ADS_VERSION}/customers/${cid}/googleAds:searchStream`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'developer-token': developerToken,
      'content-type': 'application/json',
      ...(opts.loginCustomerId ? { 'login-customer-id': opts.loginCustomerId.replace(/-/g, '') } : {}),
    },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(30_000),
  })
  const j = (await res.json().catch(() => null)) as
    | { results?: GoogleRow[]; error?: { message?: string } }[]
    | { error?: { message?: string } }
    | null
  if (!res.ok || !Array.isArray(j)) {
    const msg = !Array.isArray(j) ? j?.error?.message : undefined
    throw new AdsApiError(`Google Ads: ${msg ?? `HTTP ${res.status}`}`, res.status, res.status === 401)
  }
  const out: AdSpendRow[] = []
  for (const chunk of j) {
    for (const r of chunk.results ?? []) {
      const adId = str(r.adGroupAd?.ad?.id)
      const day = str(r.segments?.date)
      if (!adId || !day) continue
      out.push({
        day, campaign_id: str(r.campaign?.id), campaign_name: str(r.campaign?.name), adset_id: str(r.adGroup?.id), ad_id: adId, ad_name: str(r.adGroupAd?.ad?.name),
        spend: num(r.metrics?.costMicros) / 1_000_000, currency, impressions: num(r.metrics?.impressions), clicks: num(r.metrics?.clicks),
      })
    }
  }
  return out
}
