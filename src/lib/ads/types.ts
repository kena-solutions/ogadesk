// One day of spend for one ad, in the same shape for every network.
export type AdNetwork = 'meta' | 'tiktok' | 'google'

export interface AdSpendRow {
  day: string // YYYY-MM-DD
  campaign_id: string | null
  campaign_name: string | null
  adset_id: string | null
  ad_id: string
  ad_name: string | null
  spend: number // main currency unit
  currency: string | null
  impressions: number
  clicks: number
  /** Meta only: the ad account the row came from. */
  ad_account_id?: string | null
}

/** issue = the network reports a problem with it (rejected, billing...). */
export type CampaignStatus = 'live' | 'paused' | 'ended' | 'issue'

interface OnNetwork {
  name: string
  status: CampaignStatus
  /** The on/off switch at the network. An ended campaign can still be switched on. */
  switched_on: boolean
  platform_status: string | null
  /** All-time totals, in the ad account's currency. */
  spend: number
  impressions: number
  clicks: number
}

export interface PlatformCampaign extends OnNetwork {
  campaign_id: string
  objective: string | null
  starts_at: string | null
  ends_at: string | null
  /** Ads that ever delivered. */
  ad_ids: string[]
}

export interface PlatformAd extends OnNetwork {
  ad_id: string
  campaign_id: string | null
  image: string | null
  title: string | null
  text: string | null
  created_at: string | null
}

export interface AdDay {
  day: string
  spend: number
  impressions: number
  clicks: number
}

export interface FetchWindow {
  since: string // YYYY-MM-DD, inclusive
  until: string // YYYY-MM-DD, inclusive
}

export type Fetcher = typeof fetch

export class AdsApiError extends Error {
  constructor(message: string, readonly status?: number, readonly authFailed = false) {
    super(message)
  }
}

export const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
export const str = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : String(v))

/** One status from what every network tells us. */
export function adStatus(x: { gone?: boolean; endsAt?: string | null; problem?: boolean; switchedOn: boolean }, now: number = Date.now()): CampaignStatus {
  if (x.gone || (x.endsAt && Date.parse(x.endsAt) < now)) return 'ended'
  if (x.problem) return 'issue'
  return x.switchedOn ? 'live' : 'paused'
}
