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
