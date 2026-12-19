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
