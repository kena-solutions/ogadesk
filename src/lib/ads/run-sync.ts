import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt } from '@/lib/whatsapp/encryption'
import { ADS_NETWORK } from './connection'
import type { AdAccount } from './connect'
import { fetchMetaSpend } from './meta'
import { recordSpend, recordSyncFailure, syncWindow } from './sync'
import { fetchTiktokSpend } from './tiktok'
import { AdsApiError, type Fetcher } from './types'

const HOUR_MS = 3_600_000

interface AdsIntegration {
  id: string
  account_id: string
  kind: 'meta_ads' | 'tiktok_ads'
  config: { accounts?: AdAccount[]; ad_account_id?: string | null }
  secrets: string | null
  last_ok_at: string | null
}

/** Pulls the last 30 days of spend for one connected ads integration. Returns rows written, or an error message. */
export async function syncAdsIntegration(db: SupabaseClient, i: AdsIntegration, f: Fetcher = fetch): Promise<{ rows: number } | { error: string }> {
  const target = { accountId: i.account_id, integrationId: i.id }
  const adAccountId = i.config.ad_account_id
  if (!adAccountId) return { error: 'Choose an ad account first.' }
  let token = ''
  try {
    token = (JSON.parse(decrypt(i.secrets ?? '')) as { access_token?: string }).access_token ?? ''
  } catch {
    /* handled below */
  }
  if (!token) {
    await recordSyncFailure(db, target, 'The saved sign-in is unreadable. Reconnect.', true)
    return { error: 'Reconnect needed.' }
  }
  const network = ADS_NETWORK[i.kind]
  const currency = i.config.accounts?.find((a) => a.id === adAccountId)?.currency ?? null
  try {
    const win = syncWindow(30)
    const rows = network === 'meta' ? await fetchMetaSpend(token, adAccountId, win, f) : await fetchTiktokSpend(token, adAccountId, win, currency, f)
    return { rows: await recordSpend(db, { ...target, network }, rows) }
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Sync failed'
    await recordSyncFailure(db, target, message, e instanceof AdsApiError && e.authFailed)
    return { error: message }
  }
}

/** Cron entry: sync every connected ads integration whose last sync is over an hour old. */
export async function syncDueAds(db: SupabaseClient, now: number = Date.now(), f: Fetcher = fetch): Promise<{ checked: number; synced: number; failed: number }> {
  const { data } = await db
    .from('integrations')
    .select('id, account_id, kind, config, secrets, last_ok_at')
    .in('kind', ['meta_ads', 'tiktok_ads'])
    .eq('status', 'connected')
    .limit(200)
  const due = ((data ?? []) as AdsIntegration[]).filter((i) => i.config?.ad_account_id && (!i.last_ok_at || now - new Date(i.last_ok_at).getTime() >= HOUR_MS - 60_000))
  let synced = 0
  let failed = 0
  for (const i of due) {
    const r = await syncAdsIntegration(db, i, f)
    if ('error' in r) failed++
    else synced++
  }
  return { checked: due.length, synced, failed }
}
