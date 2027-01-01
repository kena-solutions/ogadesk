// Rates each campaign from its own numbers, against the workspace's other campaigns on the same network and currency.
// Sales come first, then what a lead costs, then clicks. Pure and free: no AI, no request.

export type Rating = 'scale' | 'keep' | 'watch' | 'stop' | 'unknown'

export type RatingReason =
  | 'fewViews'
  | 'returnHigh'
  | 'returnOk'
  | 'returnLow'
  | 'leadsCheap'
  | 'leadsUsual'
  | 'leadsDear'
  | 'leadsOnly'
  | 'noLeadsSpent'
  | 'noLeadsYet'
  | 'noClicks'
  | 'clicksCheap'
  | 'clicksUsual'
  | 'clicksDear'
  | 'clickRateLow'
  | 'clickRateOk'

export interface Rated {
  rating: Rating
  reason: RatingReason
  /** The numbers the reason's sentence uses. `spend` and `usual` are money. */
  values: Record<string, number>
}

export interface Rateable {
  network: string
  currency: string
  objective: string | null
  spend: number
  impressions: number
  clicks: number
  leads: number
  sales: number
  costPerLead: number | null
  return: number | null
}

/** What is normal among the workspace's own campaigns. */
export interface Usual {
  costPerLead: number | null
  costPerClick: number | null
  /** How many campaigns each was taken from: one alone has nothing to compare with. */
  leadCampaigns: number
  clickCampaigns: number
}

/** Below this, the numbers say nothing either way. */
const MIN_VIEWS = 1000
/** These are bought for views or visits, so no lead is not a failure. */
const NOT_FOR_LEADS = /AWARENESS|REACH|VIDEO|TRAFFIC|LINK_CLICKS/i

const median = (values: number[]): number | null => {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}
const round = (v: number) => Math.round(v * 100) / 100

export function usualFor(campaigns: Rateable[]): Usual {
  const seen = campaigns.filter((c) => c.impressions >= MIN_VIEWS)
  const perLead = seen.flatMap((c) => (c.costPerLead !== null && c.costPerLead > 0 ? [c.costPerLead] : []))
  const perClick = seen.flatMap((c) => (c.clicks > 0 && c.spend > 0 ? [c.spend / c.clicks] : []))
  return { costPerLead: median(perLead), costPerClick: median(perClick), leadCampaigns: perLead.length, clickCampaigns: perClick.length }
}

const rated = (rating: Rating, reason: RatingReason, values: Record<string, number> = {}): Rated => ({ rating, reason, values })

/** Percent above (positive) or below what is usual. */
const against = (value: number, usual: number) => Math.round((value / usual - 1) * 100)

export function rate(c: Rateable, usual: Usual): Rated {
  if (c.impressions < MIN_VIEWS && c.sales === 0) return rated('unknown', 'fewViews')

  if (c.return !== null) {
    if (c.return >= 2) return rated('scale', 'returnHigh', { value: c.return })
    return c.return >= 1 ? rated('keep', 'returnOk', { value: c.return }) : rated('watch', 'returnLow', { value: c.return })
  }

  if (c.leads > 0 && c.costPerLead !== null) {
    if (usual.leadCampaigns < 2 || !usual.costPerLead) return rated('keep', 'leadsOnly', { count: c.leads })
    const diff = against(c.costPerLead, usual.costPerLead)
    // A handful of cheap leads is not yet a reason to spend more.
    if (diff <= -30) return rated(c.leads >= 5 ? 'scale' : 'keep', 'leadsCheap', { percent: -diff })
    return diff >= 50 ? rated('watch', 'leadsDear', { percent: diff }) : rated('keep', 'leadsUsual')
  }

  if (usual.costPerLead && !NOT_FOR_LEADS.test(c.objective ?? '')) {
    return c.spend >= 2 * usual.costPerLead ? rated('stop', 'noLeadsSpent', { spend: c.spend, usual: round(usual.costPerLead) }) : rated('unknown', 'noLeadsYet')
  }

  if (c.clicks === 0) return rated(c.impressions >= 3 * MIN_VIEWS ? 'stop' : 'watch', 'noClicks', { count: c.impressions })
  if (usual.clickCampaigns >= 2 && usual.costPerClick) {
    const diff = against(c.spend / c.clicks, usual.costPerClick)
    if (diff <= -30) return rated('keep', 'clicksCheap', { percent: -diff })
    return diff >= 50 ? rated('watch', 'clicksDear', { percent: diff }) : rated('keep', 'clicksUsual')
  }
  const clickRate = Math.round((c.clicks / c.impressions) * 1000) / 10
  return clickRate < 0.5 ? rated('watch', 'clickRateLow', { rate: clickRate }) : rated('keep', 'clickRateOk', { rate: clickRate })
}

export function rateCampaigns<T extends Rateable>(campaigns: T[]): (T & { rated: Rated })[] {
  const peers = new Map<string, T[]>()
  const key = (c: T) => `${c.network}:${c.currency}`
  for (const c of campaigns) peers.set(key(c), [...(peers.get(key(c)) ?? []), c])
  const usual = new Map([...peers].map(([k, list]) => [k, usualFor(list)]))
  return campaigns.map((c) => ({ ...c, rated: rate(c, usual.get(key(c))!) }))
}
