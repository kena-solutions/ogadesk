import type { SupabaseClient } from '@supabase/supabase-js'

import { sealSecrets } from '@/lib/integrations/manage'
import { encrypt } from '@/lib/whatsapp/encryption'
import type { AdAccount, MetaPage } from './connect'

// One integration row per workspace per network. `config.accounts` = the ad accounts the sign-in granted.
// TikTok: `config.ad_account_id` = the one this workspace reports on (picked automatically when there is only one).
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
  const keep = (existing?.config as { ad_account_id?: string } | null)?.ad_account_id
  const stillGranted = keep && args.accounts.some((a) => a.id === keep) ? keep : null
  const config = {
    accounts: args.accounts,
    ad_account_id: stillGranted ?? (args.network === 'tiktok' && args.accounts.length === 1 ? args.accounts[0].id : null),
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

/** Picks which granted ad account to report on. Returns false when the id was not granted. */
export async function selectAdAccount(db: SupabaseClient, accountId: string, integrationId: string, adAccountId: string): Promise<boolean> {
  const { data } = await db.from('integrations').select('id, kind, config').eq('id', integrationId).eq('account_id', accountId).maybeSingle()
  const cfg = (data?.config ?? {}) as { accounts?: AdAccount[] }
  if (!data || !(data.kind === 'meta_ads' || data.kind === 'tiktok_ads') || !cfg.accounts?.some((a) => a.id === adAccountId)) return false
  await db.from('integrations').update({ config: { ...cfg, ad_account_id: adAccountId } }).eq('id', integrationId)
  return true
}
