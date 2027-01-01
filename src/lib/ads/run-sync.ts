import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt } from '@/lib/whatsapp/encryption'
import { syncCampaigns } from './campaigns'
import { ADS_NETWORK, selectedAdAccounts } from './connection'
import type { AdAccount } from './connect'
import { fetchMetaSpend } from './meta'
import { recordSpend, recordSyncFailure, syncWindow } from './sync'
import { fetchTiktokSpend } from './tiktok'
import { AdsApiError, type AdSpendRow, type Fetcher } from './types'

const HOUR_MS = 3_600_000

interface AdsIntegration {
  id: string
  account_id: string
  kind: 'meta_ads' | 'tiktok_ads'
  config: { accounts?: AdAccount[]; ad_account_id?: string | null; ad_account_ids?: string[] | null }
  secrets: string | null
  last_ok_at: string | null
}

/** The ad accounts to pull: every account a Meta connection's Pages are paired with, else the ones chosen. */
async function adAccountsOf(db: SupabaseClient, i: AdsIntegration): Promise<string[]> {
  if (i.kind === 'meta_ads') {
    const { data } = await db.from('meta_ad_links').select('ad_account_id').eq('integration_id', i.id)
    const ids = [...new Set(((data ?? []) as { ad_account_id: string }[]).map((r) => r.ad_account_id))]
    if (ids.length) return ids
  }
  return selectedAdAccounts(i.config)
}

/**
 * Pulls the last 30 days of spend and the campaign list of one connected ads integration. One ad account failing is noted on its pairs and
 * does not stop the others. Returns rows written, or an error message.
 */
export async function syncAdsIntegration(db: SupabaseClient, i: AdsIntegration, f: Fetcher = fetch): Promise<{ rows: number } | { error: string }> {
  const target = { accountId: i.account_id, integrationId: i.id }
  const adAccountIds = await adAccountsOf(db, i)
  if (!adAccountIds.length) return { error: i.kind === 'meta_ads' ? 'Connect a Page to an ad account first.' : 'Choose at least one ad account first.' }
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
  const win = syncWindow(30)
  const rows: AdSpendRow[] = []
  const failed: string[] = []
  const pulled: string[] = []
  for (const adAccountId of adAccountIds) {
    const account = i.config.accounts?.find((a) => a.id === adAccountId)
    try {
      const got =
        network === 'meta'
          ? (await fetchMetaSpend(token, adAccountId, win, f)).map((r) => ({ ...r, ad_account_id: adAccountId }))
          : (await fetchTiktokSpend(token, adAccountId, win, account?.currency ?? null, f)).map((r) => ({ ...r, ad_account_id: adAccountId }))
      rows.push(...got)
      pulled.push(adAccountId)
      if (network === 'meta') await db.from('meta_ad_links').update({ last_error: null }).eq('integration_id', i.id).eq('ad_account_id', adAccountId)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Sync failed'
      // An expired or revoked sign-in fails every account: ask to reconnect and stop.
      if (e instanceof AdsApiError && e.authFailed) {
        await recordSyncFailure(db, target, message, true)
        return { error: message }
      }
      if (network === 'meta') await db.from('meta_ad_links').update({ last_error: message.slice(0, 300) }).eq('integration_id', i.id).eq('ad_account_id', adAccountId)
      failed.push(adAccountIds.length > 1 ? `${account?.name ?? adAccountId}: ${message}` : message)
    }
  }
  try {
    const written = pulled.length ? await recordSpend(db, { ...target, network }, rows) : 0
    // The campaign list (status, all-time totals) of the accounts that answered.
    failed.push(...(await syncCampaigns(db, i, network as 'meta' | 'tiktok', token, pulled, f)))
    if (!failed.length) return { rows: written }
    await recordSyncFailure(db, target, failed.join('; '), false)
    return { error: failed.join('; ') }
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Sync failed'
    await recordSyncFailure(db, target, message, false)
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
  const { data: links } = await db.from('meta_ad_links').select('integration_id')
  const paired = new Set(((links ?? []) as { integration_id: string }[]).map((l) => l.integration_id))
  const due = ((data ?? []) as AdsIntegration[]).filter((i) => (paired.has(i.id) || selectedAdAccounts(i.config).length > 0) && (!i.last_ok_at || now - new Date(i.last_ok_at).getTime() >= HOUR_MS - 60_000))
  let synced = 0
  let failed = 0
  for (const i of due) {
    const r = await syncAdsIntegration(db, i, f)
    if ('error' in r) failed++
    else synced++
  }
  return { checked: due.length, synced, failed }
}
