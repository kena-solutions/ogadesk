import { META_GRAPH_VERSION } from './meta'
import { AdsApiError, type Fetcher } from './types'

// Switching one campaign or ad on or off at its network. Meta needs ads_management; TikTok the Ads Management scope.

export interface SwitchTarget {
  network: 'meta' | 'tiktok'
  level: 'campaign' | 'ad'
  /** The network's id of the campaign or ad. */
  id: string
  adAccountId: string
}

export async function setSwitch(token: string, target: SwitchTarget, on: boolean, f: Fetcher = fetch): Promise<void> {
  if (target.network === 'meta') {
    const res = await f(`https://graph.facebook.com/${META_GRAPH_VERSION}/${target.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ status: on ? 'ACTIVE' : 'PAUSED', access_token: token }).toString(),
      signal: AbortSignal.timeout(20_000),
    })
    const j = (await res.json().catch(() => null)) as { error?: { message?: string; error_user_msg?: string; code?: number } } | null
    if (!res.ok || !j || j.error) throw new AdsApiError(`Meta: ${j?.error?.error_user_msg ?? j?.error?.message ?? `HTTP ${res.status}`}`, res.status, j?.error?.code === 190)
    return
  }
  const res = await f(`https://business-api.tiktok.com/open_api/v1.3/${target.level}/status/update/`, {
    method: 'POST',
    headers: { 'Access-Token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ advertiser_id: target.adAccountId, [`${target.level}_ids`]: [target.id], operation_status: on ? 'ENABLE' : 'DISABLE' }),
    signal: AbortSignal.timeout(20_000),
  })
  const j = (await res.json().catch(() => null)) as { code?: number; message?: string } | null
  if (!res.ok || !j || (j.code !== undefined && j.code !== 0)) throw new AdsApiError(`TikTok: ${j?.message ?? `HTTP ${res.status}`}`, res.status, j?.code === 40105 || j?.code === 40104)
}
