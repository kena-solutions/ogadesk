import type { SupabaseClient } from '@supabase/supabase-js'

import { parseStoredAudience, type AudienceConfig } from '@/lib/broadcast-audience'

// What the campaign screens read. Service-role client, account id already authorised.

export interface CampaignSummary {
  id: string
  name: string
  subject: string | null
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled'
  total_recipients: number
  created_at: string
  started_at: string | null
  finished_at: string | null
  scheduled_at: string | null
  /** The template it was made from (null when that template was deleted). */
  template_name?: string | null
  delivered?: number
  opened?: number
  /** People who clicked a link, and whether there was one to click. */
  clicked?: number
  has_links?: boolean
}

export interface CampaignStats {
  /** Recipients by status: pending, sent, delivered, failed, skipped. */
  recipients: Record<string, number>
  /** Skipped, by reason (unsubscribed, no_address, blocked, no_credits, ...). */
  skipped: Record<string, number>
  /** People counted once each: delivered, open, click, bounce, complaint, unsubscribe, failed. `_auto` = scanners and prefetch. */
  events: Record<string, number>
  links: { url: string; clicks: number }[]
}

export interface CampaignDetail extends CampaignSummary {
  channel: 'email' | 'sms'
  template_id: string | null
  sms_template_id?: string | null
  stats: CampaignStats
}

const SUMMARY = 'id, name, subject, status, total_recipients, created_at, started_at, finished_at, scheduled_at'

export async function listCampaigns(db: SupabaseClient, accountId: string, channel: 'email' | 'sms' = 'email'): Promise<CampaignSummary[]> {
  const { data, error } = await db.from('campaigns').select(SUMMARY).eq('account_id', accountId).eq('channel', channel).is('automation_id', null).order('created_at', { ascending: false }).limit(200)
  if (error) throw new Error(`Could not read the campaigns: ${error.message}`)
  const list = (data ?? []) as CampaignSummary[]
  if (list.length === 0) return list
  // Template names and delivery counts for the whole list in one query. Without them the list still works.
  const { data: extra } = await db.rpc('campaign_list_stats', { p_account: accountId, p_ids: list.map((c) => c.id) })
  const byId = new Map((Array.isArray(extra) ? (extra as { campaign_id: string; template_name: string | null; delivered: number | string; opened: number | string; clicked?: number | string; has_links?: boolean }[]) : []).map((r) => [r.campaign_id, r]))
  return list.map((c) => {
    const x = byId.get(c.id)
    return x ? { ...c, template_name: x.template_name, delivered: Number(x.delivered), opened: Number(x.opened), clicked: Number(x.clicked ?? 0), has_links: x.has_links === true } : c
  })
}

export async function getCampaign(db: SupabaseClient, accountId: string, id: string): Promise<CampaignDetail | null> {
  const { data, error } = await db.from('campaigns').select(`${SUMMARY}, template_id, sms_template_id, channel`).eq('account_id', accountId).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not read the campaign: ${error.message}`)
  if (!data) return null
  const { data: stats, error: statsError } = await db.rpc('campaign_stats', { p_account: accountId, p_campaign: id })
  if (statsError) throw new Error(`Could not read the results: ${statsError.message}`)
  return { ...(data as Omit<CampaignDetail, 'stats'>), stats: { recipients: {}, skipped: {}, events: {}, links: [], ...((stats as Partial<CampaignStats> | null) ?? {}) } }
}

const MAX_CONTACT_IDS = 100_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The audience a client sent, reduced to what the resolver understands. */
export function cleanAudience(raw: unknown): AudienceConfig {
  const audience = parseStoredAudience(raw)
  const ids = (raw as { contactIds?: unknown } | null)?.contactIds
  if (audience.type === 'contacts') {
    audience.contactIds = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, MAX_CONTACT_IDS) : []
  }
  // A CSV list lives only in the browser tab: the form turns it into contacts first.
  if (audience.type === 'csv') return { type: 'contacts', contactIds: [] }
  return audience
}
