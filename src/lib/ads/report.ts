import { rateCampaigns, type Rated } from './rate'
import type { CampaignStatus } from './types'

// Ads report: spend per campaign beside the conversations those ads started. A "conversation" here is a contact whose
// first touch was a Click-to-WhatsApp ad (contacts.utm_campaign = the ad id Meta put in the referral). Pure.

export interface SpendRow {
  network: string
  campaign_id: string | null
  campaign_name: string | null
  ad_id: string
  spend: number | string
  currency: string | null
  impressions: number | string
  clicks: number | string
}

export interface CampaignLine {
  network: string
  campaign_id: string
  name: string
  currency: string
  spend: number
  clicks: number
  impressions: number
  conversations: number
  /** null when no conversation is attributed (always null for TikTok: no ad id comes through WhatsApp). */
  costPerConversation: number | null
}

export interface CurrencyTotal {
  currency: string
  spend: number
  clicks: number
  impressions: number
  conversations: number
  costPerConversation: number | null
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const round = (v: number) => Math.round(v * 100) / 100

export function buildAdsReport(rows: SpendRow[], conversationsByAd: Map<string, number>): { campaigns: CampaignLine[]; totals: CurrencyTotal[] } {
  const campaigns = new Map<string, CampaignLine>()
  const adsSeen = new Map<string, Set<string>>() // campaign key -> ad ids (conversations counted once per ad)
  for (const r of rows) {
    const currency = r.currency ?? '—'
    const cid = r.campaign_id ?? r.ad_id
    const key = `${r.network}:${cid}:${currency}`
    let line = campaigns.get(key)
    if (!line) {
      line = { network: r.network, campaign_id: cid, name: r.campaign_name ?? cid, currency, spend: 0, clicks: 0, impressions: 0, conversations: 0, costPerConversation: null }
      campaigns.set(key, line)
      adsSeen.set(key, new Set())
    }
    line.spend += n(r.spend)
    line.clicks += n(r.clicks)
    line.impressions += n(r.impressions)
    const seen = adsSeen.get(key)!
    if (r.network === 'meta' && !seen.has(r.ad_id)) {
      seen.add(r.ad_id)
      line.conversations += conversationsByAd.get(r.ad_id) ?? 0
    }
  }
  const lines = [...campaigns.values()].map((l) => ({
    ...l,
    spend: round(l.spend),
    costPerConversation: l.conversations > 0 ? round(l.spend / l.conversations) : null,
  }))
  lines.sort((a, b) => b.spend - a.spend)

  const totals = new Map<string, CurrencyTotal>()
  for (const l of lines) {
    const t = totals.get(l.currency) ?? { currency: l.currency, spend: 0, clicks: 0, impressions: 0, conversations: 0, costPerConversation: null }
    t.spend += l.spend
    t.clicks += l.clicks
    t.impressions += l.impressions
    t.conversations += l.conversations
    totals.set(l.currency, t)
  }
  const out = [...totals.values()].map((t) => ({ ...t, spend: round(t.spend), costPerConversation: t.conversations > 0 ? round(t.spend / t.conversations) : null }))
  return { campaigns: lines, totals: out }
}

// ---------- The Ads tab: every campaign with the leads and sales it brought ----------

export interface CampaignRecord {
  id: string
  network: 'meta' | 'tiktok'
  integration_id: string
  campaign_id: string
  name: string
  status: CampaignStatus
  switched_on: boolean
  objective: string | null
  starts_at: string | null
  ends_at: string | null
  ad_ids: string[] | null
  spend: number | string
  impressions: number | string
  clicks: number | string
  currency: string | null
}

export interface LeadContact {
  id: string
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
}

export interface WonDeal {
  contact_id: string
  value: number | string | null
  currency: string | null
}

export interface Results {
  spend: number
  impressions: number
  clicks: number
  leads: number
  /** Won deals of those leads. */
  sales: number
  /** Value of the won deals in the campaign's own currency. */
  revenue: number
  costPerLead: number | null
  /** revenue / spend, e.g. 2 = earned twice what it cost. */
  return: number | null
}

export interface CampaignItem extends Results {
  id: string
  network: 'meta' | 'tiktok'
  campaignId: string
  name: string
  status: CampaignStatus
  switchedOn: boolean
  objective: string | null
  startsAt: string | null
  endsAt: string | null
  currency: string
  rated: Rated
}

export interface AdsTotals extends Results {
  currency: string
}

/** Who came from an ad: Click-to-WhatsApp chats for Meta, tagged links for TikTok. */
export function isAdLead(c: LeadContact, network: 'meta' | 'tiktok'): boolean {
  return network === 'meta' ? c.utm_medium === 'click_to_whatsapp' : /tiktok/i.test(c.utm_source ?? '')
}

/** Contact id -> the key (campaign row id, or ad id) that brought them. `keys` maps what the link carried to it. */
export function attribute(contacts: LeadContact[], keys: Record<'meta' | 'tiktok', Map<string, string>>): Map<string, string> {
  const out = new Map<string, string>()
  for (const c of contacts) {
    const tag = c.utm_campaign?.trim().toLowerCase()
    if (!tag) continue
    for (const network of ['meta', 'tiktok'] as const) {
      const key = isAdLead(c, network) ? keys[network].get(tag) : undefined
      if (key) out.set(c.id, key)
    }
  }
  return out
}

/** What can be matched to each campaign: its ad ids (Meta), or its id or name in utm_campaign (TikTok). */
export function campaignKeys(campaigns: CampaignRecord[]): Record<'meta' | 'tiktok', Map<string, string>> {
  const keys = { meta: new Map<string, string>(), tiktok: new Map<string, string>() }
  for (const c of campaigns) {
    if (c.network === 'meta') for (const ad of c.ad_ids ?? []) keys.meta.set(ad, c.id)
    else for (const tag of [c.name, c.campaign_id, ...(c.ad_ids ?? [])]) keys.tiktok.set(tag.trim().toLowerCase(), c.id)
  }
  return keys
}

export function results(x: { spend: number; impressions: number; clicks: number; leads: number; sales: number; revenue: number }): Results {
  return {
    ...x,
    spend: round(x.spend),
    revenue: round(x.revenue),
    costPerLead: x.leads > 0 ? round(x.spend / x.leads) : null,
    return: x.spend > 0 && x.revenue > 0 ? round(x.revenue / x.spend) : null,
  }
}

/** Leads, sales and revenue per attribution key. Revenue only counts deals in `currencyOf(key)`. */
export function outcomes(attribution: Map<string, string>, deals: WonDeal[], currencyOf: (key: string) => string | null) {
  const out = new Map<string, { leads: number; sales: number; revenue: number }>()
  const at = (key: string) => {
    let o = out.get(key)
    if (!o) out.set(key, (o = { leads: 0, sales: 0, revenue: 0 }))
    return o
  }
  for (const key of attribution.values()) at(key).leads++
  for (const d of deals) {
    const key = attribution.get(d.contact_id)
    if (!key) continue
    const o = at(key)
    o.sales++
    if (d.currency && d.currency === currencyOf(key)) o.revenue += n(d.value)
  }
  return out
}

export const NO_OUTCOME = { leads: 0, sales: 0, revenue: 0 }

/** `period` (keyed `integration:campaign`) replaces the all-time numbers when a date range is chosen. */
export function buildCampaignList(
  campaigns: CampaignRecord[],
  contacts: LeadContact[],
  deals: WonDeal[],
  period: Map<string, { spend: number; impressions: number; clicks: number }> | null = null,
): { campaigns: CampaignItem[]; totals: AdsTotals[] } {
  const currency = new Map(campaigns.map((c) => [c.id, c.currency]))
  const byCampaign = outcomes(attribute(contacts, campaignKeys(campaigns)), deals, (id) => currency.get(id) ?? null)
  const items = campaigns.map((c): Omit<CampaignItem, 'rated'> => {
    const money = period ? (period.get(`${c.integration_id}:${c.campaign_id}`) ?? { spend: 0, impressions: 0, clicks: 0 }) : { spend: n(c.spend), impressions: n(c.impressions), clicks: n(c.clicks) }
    return {
      id: c.id,
      network: c.network,
      campaignId: c.campaign_id,
      name: c.name,
      status: c.status,
      switchedOn: c.switched_on,
      objective: c.objective,
      startsAt: c.starts_at,
      endsAt: c.ends_at,
      currency: c.currency ?? '—',
      ...results({ ...money, ...(byCampaign.get(c.id) ?? NO_OUTCOME) }),
    }
  })
  items.sort((a, b) => b.spend - a.spend || (b.startsAt ?? '').localeCompare(a.startsAt ?? ''))

  const sums = new Map<string, { spend: number; impressions: number; clicks: number; leads: number; sales: number; revenue: number }>()
  for (const i of items) {
    const t = sums.get(i.currency) ?? { spend: 0, impressions: 0, clicks: 0, ...NO_OUTCOME }
    sums.set(i.currency, { spend: t.spend + i.spend, impressions: t.impressions + i.impressions, clicks: t.clicks + i.clicks, leads: t.leads + i.leads, sales: t.sales + i.sales, revenue: t.revenue + i.revenue })
  }
  return { campaigns: rateCampaigns(items), totals: [...sums].map(([c, t]) => ({ currency: c, ...results(t) })).sort((a, b) => b.spend - a.spend) }
}
