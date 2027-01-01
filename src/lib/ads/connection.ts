import type { SupabaseClient } from '@supabase/supabase-js'

import { sealSecrets } from '@/lib/integrations/manage'
import { encrypt } from '@/lib/whatsapp/encryption'
import type { AdAccount, MetaPage } from './connect'
import { selectedAdAccounts } from './connection-shared'
import { dropCampaigns } from './campaigns'

export { selectedAdAccounts }

// One integration row per workspace per network. `config.accounts` = the ad accounts the sign-in granted.
// TikTok: `config.ad_account_ids` = the ad accounts this workspace reports on (all picked automatically when only one is
// granted). Connections made before kept a single `config.ad_account_id`; selectedAdAccounts reads both.
// Meta: the Pages the sign-in granted are in `config.pages` (their tokens sealed beside the user token), and each
// connected Page → ad account pair is a row in meta_ad_links (./links.ts). `config.ad_account_id` is only set on
// connections made before pairs existed.

export const ADS_KIND: Record<'meta' | 'tiktok', 'meta_ads' | 'tiktok_ads'> = { meta: 'meta_ads', tiktok: 'tiktok_ads' }
export const ADS_NAME: Record<'meta_ads' | 'tiktok_ads', string> = { meta_ads: 'Meta Ads', tiktok_ads: 'TikTok Ads' }
export const ADS_NETWORK: Record<'meta_ads' | 'tiktok_ads', 'meta' | 'tiktok'> = { meta_ads: 'meta', tiktok_ads: 'tiktok' }

export async function saveAdsConnection(
  db: SupabaseClient,
  args: {
    accountId: string
    userId: string
    network: 'meta' | 'tiktok'
    accessToken: string
    expiresAt: string | null
    accounts: AdAccount[]
    meta?: { pages: MetaPage[]; permissions: string[]; userId: string | null }
  },
): Promise<{ id: string; reconnected: boolean }> {
  const kind = ADS_KIND[args.network]
  const pageTokens = Object.fromEntries((args.meta?.pages ?? []).flatMap((p) => (p.accessToken ? [[p.id, p.accessToken]] : [])))
  const sealed = {
    ...sealSecrets({ access_token: args.accessToken }),
    ...(args.meta ? { secrets: encrypt(JSON.stringify({ access_token: args.accessToken, page_tokens: pageTokens })) } : {}),
  }
  const { data: existing } = await db.from('integrations').select('id, config').eq('account_id', args.accountId).eq('kind', kind).maybeSingle()
  // Reconnecting keeps the previous choice for the accounts still granted; a single granted TikTok account is picked for them.
  const kept = selectedAdAccounts(existing?.config as { ad_account_ids?: string[]; ad_account_id?: string } | null).filter((id) => args.accounts.some((a) => a.id === id))
  const config = {
    accounts: args.accounts,
    // Meta pairs Pages with ad accounts instead (meta_ad_links); only older Meta connections still carry one id here.
    ...(args.network === 'tiktok'
      ? { ad_account_ids: kept.length ? kept : args.accounts.length === 1 ? [args.accounts[0].id] : [] }
      : { ad_account_id: kept[0] ?? null }),
    token_expires_at: args.expiresAt,
    ...(args.meta ? { pages: args.meta.pages.map(({ id, name }) => ({ id, name })), permissions: args.meta.permissions, meta_user_id: args.meta.userId } : {}),
  }
  if (existing) {
    const { error } = await db.from('integrations').update({ ...sealed, config, status: 'connected', last_error: null }).eq('id', existing.id)
    if (error) throw new Error(error.message)
    return { id: existing.id as string, reconnected: true }
  }
  const { data: row, error } = await db
    .from('integrations')
    .insert({ account_id: args.accountId, kind, name: ADS_NAME[kind], status: 'connected', config, ...sealed, created_by: args.userId })
    .select('id')
    .single()
  if (error || !row) throw new Error(error?.message ?? 'insert failed')
  return { id: row.id as string, reconnected: false }
}

/**
 * Chooses which granted ad accounts to report on (TikTok). Returns false when an id was not granted. Spend of accounts
 * no longer ticked is deleted, as for Meta pairs.
 */
export async function selectAdAccounts(db: SupabaseClient, accountId: string, integrationId: string, adAccountIds: string[]): Promise<boolean> {
  const { data } = await db.from('integrations').select('id, kind, config').eq('id', integrationId).eq('account_id', accountId).maybeSingle()
  const cfg = (data?.config ?? {}) as { accounts?: AdAccount[]; ad_account_ids?: string[]; ad_account_id?: string | null }
  const ids = [...new Set(adAccountIds)]
  if (!data || data.kind !== 'tiktok_ads' || !ids.every((id) => cfg.accounts?.some((a) => a.id === id))) return false
  const before = selectedAdAccounts(cfg)
  const dropped = before.filter((id) => !ids.includes(id))
  const { ad_account_id: _legacy, ...rest } = cfg
  void _legacy
  await db.from('integrations').update({ config: { ...rest, ad_account_ids: ids } }).eq('id', integrationId)
  if (dropped.length) await db.from('ad_spend_daily').delete().eq('integration_id', integrationId).in('ad_account_id', dropped)
  await dropCampaigns(db, integrationId, dropped)
  // A connection made before accounts were tagged reported on one account: its rows carry no ad_account_id.
  if (cfg.ad_account_id && !ids.includes(cfg.ad_account_id)) await db.from('ad_spend_daily').delete().eq('integration_id', integrationId).is('ad_account_id', null)
  return true
}
