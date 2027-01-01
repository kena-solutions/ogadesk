import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query'
import { decrypt } from '@/lib/whatsapp/encryption'
import { META_MANAGE_SCOPE } from './connect'
import { selectedAdAccounts } from './connection'
import { attribute, buildCampaignList, campaignKeys, isAdLead, NO_OUTCOME, outcomes, results, type CampaignItem, type CampaignRecord, type LeadContact, type WonDeal } from './report'
import { fetchMetaAd, fetchMetaCampaignAds } from './meta'
import { fetchTiktokAds } from './tiktok'
import { syncWindow } from './sync'
import type { AdDay, PlatformAd } from './types'

// What the Ads tab reads. Every query filters by account_id, so it works with a member's client (RLS) or the server's.

export type AdsRange = 'all' | '30d'

export interface AdsConnectionState {
  id: string
  network: 'meta' | 'tiktok'
  status: string
  lastSyncedAt: string | null
  error: string | null
  /** An ad account has been chosen, so there is something to pull. */
  ready: boolean
  /** The sign-in allows switching campaigns on and off. */
  canManage: boolean
}

const COLUMNS = 'id, network, integration_id, ad_account_id, campaign_id, name, status, switched_on, objective, starts_at, ends_at, ad_ids, spend, impressions, clicks, currency'
type CampaignRow = CampaignRecord & { ad_account_id: string }

const NETWORK = { meta_ads: 'meta', tiktok_ads: 'tiktok' } as const

/** The workspace's ads connections, without anything secret. Read with the server's client: members may not see the row. */
export async function adsConnections(accountId: string, db: SupabaseClient = supabaseAdmin()): Promise<AdsConnectionState[]> {
  const [{ data }, { data: links }] = await Promise.all([
    db.from('integrations').select('id, kind, status, last_ok_at, last_error, config').eq('account_id', accountId).in('kind', ['meta_ads', 'tiktok_ads']),
    db.from('meta_ad_links').select('integration_id').eq('account_id', accountId),
  ])
  const paired = new Set(((links ?? []) as { integration_id: string }[]).map((l) => l.integration_id))
  return ((data ?? []) as { id: string; kind: keyof typeof NETWORK; status: string; last_ok_at: string | null; last_error: string | null; config: { permissions?: string[]; ad_account_id?: string | null; ad_account_ids?: string[] | null } | null }[]).map((i) => ({
    id: i.id,
    network: NETWORK[i.kind],
    status: i.status,
    lastSyncedAt: i.last_ok_at,
    error: i.last_error,
    ready: paired.has(i.id) || selectedAdAccounts(i.config).length > 0,
    // TikTok does not report its scopes, so its own answer decides when a switch is tried.
    canManage: i.kind === 'tiktok_ads' || Boolean(i.config?.permissions?.includes(META_MANAGE_SCOPE)),
  }))
}

async function leadContacts(db: SupabaseClient, accountId: string, since: string | null): Promise<LeadContact[]> {
  return fetchAllPages<LeadContact>((from, to) => {
    let q = db.from('contacts').select('id, utm_source, utm_medium, utm_campaign').eq('account_id', accountId).not('utm_campaign', 'is', null).or('utm_medium.eq.click_to_whatsapp,utm_source.ilike.*tiktok*')
    if (since) q = q.gte('created_at', `${since}T00:00:00Z`)
    return q.order('id').range(from, to)
  })
}

const wonDeals = (db: SupabaseClient, accountId: string, contactIds: string[]) =>
  fetchAllInChunks<WonDeal, string>(contactIds, (slice, from, to) => db.from('deals').select('contact_id, value, currency').eq('account_id', accountId).eq('status', 'won').in('contact_id', slice).order('id').range(from, to))

async function periodTotals(db: SupabaseClient, accountId: string, since: string) {
  const rows = await fetchAllPages<{ integration_id: string; campaign_id: string | null; spend: number | string; impressions: number | string; clicks: number | string }>((from, to) =>
    db.from('ad_spend_daily').select('integration_id, campaign_id, spend, impressions, clicks').eq('account_id', accountId).gte('day', since).order('id').range(from, to),
  )
  const out = new Map<string, { spend: number; impressions: number; clicks: number }>()
  for (const r of rows) {
    const key = `${r.integration_id}:${r.campaign_id}`
    const t = out.get(key) ?? { spend: 0, impressions: 0, clicks: 0 }
    out.set(key, { spend: t.spend + Number(r.spend), impressions: t.impressions + Number(r.impressions), clicks: t.clicks + Number(r.clicks) })
  }
  return out
}

const allCampaigns = (db: SupabaseClient, accountId: string) =>
  fetchAllPages<CampaignRow>((from, to) => db.from('ad_campaigns').select(COLUMNS).eq('account_id', accountId).order('id').range(from, to))

export async function loadCampaignList(db: SupabaseClient, accountId: string, range: AdsRange) {
  const since = range === '30d' ? syncWindow(30).since : null
  const [campaigns, contacts, period] = await Promise.all([
    allCampaigns(db, accountId),
    leadContacts(db, accountId, since),
    since ? periodTotals(db, accountId, since) : null,
  ])
  const attributed = attribute(contacts, campaignKeys(campaigns))
  const deals = await wonDeals(db, accountId, [...attributed.keys()])
  return buildCampaignList(campaigns, contacts, deals, period)
}

// ---------- One campaign, one ad ----------

interface Opened {
  row: CampaignRow
  token: string
}

export class AdsNotFound extends Error {}

/** The stored campaign (through the caller's client) and the sign-in that can read it. Throws AdsNotFound. */
export async function openCampaign(db: SupabaseClient, accountId: string, id: string): Promise<Opened> {
  const { data: row } = await db.from('ad_campaigns').select(COLUMNS).eq('account_id', accountId).eq('id', id).maybeSingle()
  if (!row) throw new AdsNotFound()
  const { data: integration } = await supabaseAdmin().from('integrations').select('secrets').eq('id', (row as CampaignRow).integration_id).eq('account_id', accountId).maybeSingle()
  let token = ''
  try {
    token = (JSON.parse(decrypt((integration?.secrets as string | null) ?? '')) as { access_token?: string }).access_token ?? ''
  } catch {
    /* an unreadable sign-in shows as the network refusing the request */
  }
  return { row: row as CampaignRow, token }
}

const message = (e: unknown) => (e instanceof Error ? e.message : 'The ad network could not be reached.')

/** An ad of a finished campaign is finished too, whatever its own switch says. */
const within = (row: CampaignRow, ad: PlatformAd): PlatformAd => (row.status === 'ended' && ad.status !== 'ended' ? { ...ad, status: 'ended' } : ad)

export async function loadCampaignDetail(db: SupabaseClient, accountId: string, id: string) {
  const { row, token } = await openCampaign(db, accountId, id)
  // The whole list: a rating compares this campaign with the others.
  const [all, contacts] = await Promise.all([allCampaigns(db, accountId), leadContacts(db, accountId, null)])
  const attributed = attribute(contacts, campaignKeys(all))
  const deals = await wonDeals(db, accountId, [...attributed.keys()])
  const campaign: CampaignItem = buildCampaignList(all, contacts, deals).campaigns.find((c) => c.id === row.id)!

  let ads: PlatformAd[] = []
  let adsError: string | null = null
  try {
    ads = row.network === 'meta' ? await fetchMetaCampaignAds(token, row.campaign_id) : await fetchTiktokAds(token, row.ad_account_id, { campaignId: row.campaign_id })
  } catch (e) {
    adsError = message(e)
  }
  // The same matching, one level down: here the key is the ad itself.
  const byAdKeys = { meta: new Map<string, string>(), tiktok: new Map<string, string>() }
  for (const a of ads) byAdKeys[row.network].set(a.ad_id, a.ad_id)
  const perAd = outcomes(attribute(contacts, byAdKeys), deals, () => row.currency)
  return {
    campaign,
    adsError,
    ads: ads
      .map((a) => within(row, a))
      .map((a) => ({ ...a, ...results({ spend: a.spend, impressions: a.impressions, clicks: a.clicks, ...(perAd.get(a.ad_id) ?? NO_OUTCOME) }) }))
      .sort((a, b) => b.spend - a.spend),
  }
}

const PEOPLE_SHOWN = 200

export async function loadAdDetail(db: SupabaseClient, accountId: string, id: string, adId: string) {
  const { row, token } = await openCampaign(db, accountId, id)
  let ad: PlatformAd
  let daily: AdDay[]
  if (row.network === 'meta') ({ ad, daily } = await fetchMetaAd(token, adId))
  else {
    const found = (await fetchTiktokAds(token, row.ad_account_id, { adId }))[0]
    if (!found) throw new AdsNotFound()
    ad = found
    // TikTok gives day-by-day numbers 30 days at a time; the hourly sync has already kept them.
    const { data } = await db.from('ad_spend_daily').select('day, spend, impressions, clicks').eq('account_id', accountId).eq('integration_id', row.integration_id).eq('ad_id', adId).order('day')
    daily = ((data ?? []) as AdDay[]).map((d) => ({ day: d.day, spend: Number(d.spend), impressions: Number(d.impressions), clicks: Number(d.clicks) }))
  }
  if (ad.campaign_id !== row.campaign_id) throw new AdsNotFound()

  const { data } = await db.from('contacts').select('id, name, phone, created_at, utm_source, utm_medium, utm_campaign').eq('account_id', accountId).eq('utm_campaign', adId).order('created_at', { ascending: false }).limit(1000)
  const leads = ((data ?? []) as (LeadContact & { name: string | null; phone: string | null; created_at: string })[]).filter((c) => isAdLead(c, row.network))
  const deals = await wonDeals(db, accountId, leads.map((c) => c.id))
  const key = new Map(leads.map((c) => [c.id, adId]))
  const total = outcomes(key, deals, () => row.currency).get(adId) ?? NO_OUTCOME
  const bought = outcomes(new Map(leads.map((c) => [c.id, c.id])), deals, () => row.currency)
  return {
    campaign: { id: row.id, name: row.name, network: row.network, currency: row.currency ?? '—' },
    ad: { ...within(row, ad), ...results({ spend: ad.spend, impressions: ad.impressions, clicks: ad.clicks, ...total }) },
    daily,
    people: leads.slice(0, PEOPLE_SHOWN).map((c) => ({ id: c.id, name: c.name, phone: c.phone, createdAt: c.created_at, sales: bought.get(c.id)?.sales ?? 0, revenue: bought.get(c.id)?.revenue ?? 0 })),
  }
}
