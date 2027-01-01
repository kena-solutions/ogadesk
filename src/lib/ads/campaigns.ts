import type { SupabaseClient } from '@supabase/supabase-js'

import type { AdAccount } from './connect'
import { fetchMetaCampaigns } from './meta'
import { fetchTiktokCampaigns } from './tiktok'
import type { AdNetwork, Fetcher, PlatformCampaign } from './types'

// The Ads tab's campaigns (ad_campaigns): every campaign of a connected ad account with its all-time totals, mirrored
// from the network on each sync.

type Network = Extract<AdNetwork, 'meta' | 'tiktok'>

export async function fetchCampaigns(network: Network, token: string, adAccountId: string, f: Fetcher = fetch): Promise<PlatformCampaign[]> {
  return network === 'meta' ? fetchMetaCampaigns(token, adAccountId, f) : fetchTiktokCampaigns(token, adAccountId, f)
}

/** Makes the stored campaigns of one ad account match the network's list. */
export async function saveCampaigns(
  db: SupabaseClient,
  target: { accountId: string; integrationId: string; network: Network; adAccountId: string; currency: string | null },
  campaigns: PlatformCampaign[],
): Promise<void> {
  const updated_at = new Date().toISOString()
  for (let i = 0; i < campaigns.length; i += 200) {
    const rows = campaigns.slice(i, i + 200).map((c) => ({
      ...c,
      account_id: target.accountId,
      integration_id: target.integrationId,
      network: target.network,
      ad_account_id: target.adAccountId,
      currency: target.currency,
      updated_at,
    }))
    const { error } = await db.from('ad_campaigns').upsert(rows, { onConflict: 'integration_id,campaign_id' })
    if (error) throw new Error(`Could not save campaigns: ${error.message}`)
  }
  // Campaigns deleted at the network were not in this round.
  const { error } = await db.from('ad_campaigns').delete().eq('integration_id', target.integrationId).eq('ad_account_id', target.adAccountId).lt('updated_at', updated_at)
  if (error) throw new Error(`Could not remove old campaigns: ${error.message}`)
}

/** Refreshes the campaigns of these ad accounts. One account failing does not stop the others; returns what failed. */
export async function syncCampaigns(
  db: SupabaseClient,
  i: { id: string; account_id: string; config: { accounts?: AdAccount[] } },
  network: Network,
  token: string,
  adAccountIds: string[],
  f: Fetcher = fetch,
): Promise<string[]> {
  const failed: string[] = []
  for (const adAccountId of adAccountIds) {
    const account = i.config.accounts?.find((a) => a.id === adAccountId)
    try {
      const campaigns = await fetchCampaigns(network, token, adAccountId, f)
      await saveCampaigns(db, { accountId: i.account_id, integrationId: i.id, network, adAccountId, currency: account?.currency ?? null }, campaigns)
    } catch (e) {
      const name = adAccountIds.length > 1 ? ` (${account?.name ?? adAccountId})` : ''
      failed.push(`Campaign list${name}: ${e instanceof Error ? e.message : 'could not be read'}`)
    }
  }
  return failed
}

/** Forget the campaigns of ad accounts this connection no longer reports on. */
export async function dropCampaigns(db: SupabaseClient, integrationId: string, adAccountIds: string[]): Promise<void> {
  if (adAccountIds.length) await db.from('ad_campaigns').delete().eq('integration_id', integrationId).in('ad_account_id', adAccountIds)
}
