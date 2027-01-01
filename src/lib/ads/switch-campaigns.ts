import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { adsConnections, openCampaign, AdsNotFound } from './queries'
import { fetchMetaAd } from './meta'
import { fetchTiktokAds } from './tiktok'
import { setSwitch } from './switch'

// Pausing and turning on from the Ads tab. The caller must already be an admin of the workspace.

export interface SwitchResult {
  id: string
  name: string
  ok: boolean
  /** 'ended' | 'reconnect' | 'not_found', or the network's own words. */
  error?: string
}

interface Actor {
  accountId: string
  userId: string
}

async function actorName(userId: string): Promise<string> {
  const { data } = await supabaseAdmin().from('profiles').select('full_name, email').eq('user_id', userId).maybeSingle()
  return (data?.full_name as string | null) || (data?.email as string | null) || 'an admin'
}

async function log(accountId: string, integrationId: string, ok: boolean, message: string) {
  await supabaseAdmin().from('integration_sync_log').insert({ account_id: accountId, integration_id: integrationId, type: 'event', status: ok ? 'ok' : 'error', message: message.slice(0, 300), rows_count: 1 })
}

/** Switches campaigns (or, with `adId`, one ad of one campaign). One failing does not stop the others. */
export async function switchCampaigns(db: SupabaseClient, actor: Actor, ids: string[], on: boolean, adId?: string): Promise<SwitchResult[]> {
  const [connections, who] = await Promise.all([adsConnections(actor.accountId), actorName(actor.userId)])
  const results: SwitchResult[] = []
  for (const id of ids) {
    let name = ''
    try {
      const { row, token } = await openCampaign(db, actor.accountId, id)
      name = row.name
      if (!connections.find((c) => c.id === row.integration_id)?.canManage) {
        results.push({ id, name, ok: false, error: 'reconnect' })
        continue
      }
      if (on && row.status === 'ended') {
        results.push({ id, name, ok: false, error: 'ended' })
        continue
      }
      if (adId) {
        // The ad must belong to this campaign before it is touched.
        const ad = row.network === 'meta' ? (await fetchMetaAd(token, adId)).ad : (await fetchTiktokAds(token, row.ad_account_id, { adId }))[0]
        if (!ad || ad.campaign_id !== row.campaign_id) throw new AdsNotFound()
        name = ad.name
      }
      const what = adId ? `ad "${name}"` : `campaign "${name}"`
      try {
        await setSwitch(token, { network: row.network, level: adId ? 'ad' : 'campaign', id: adId ?? row.campaign_id, adAccountId: row.ad_account_id }, on)
      } catch (e) {
        await log(actor.accountId, row.integration_id, false, `${on ? 'Turning on' : 'Pausing'} ${what} by ${who} failed: ${e instanceof Error ? e.message : 'unknown error'}`)
        throw e
      }
      // Shown right away; the next sync reads the network's own word for it.
      if (!adId) await supabaseAdmin().from('ad_campaigns').update({ switched_on: on, status: row.status === 'ended' ? 'ended' : on ? 'live' : 'paused' }).eq('id', id).eq('account_id', actor.accountId)
      await log(actor.accountId, row.integration_id, true, `${on ? 'Turned on' : 'Paused'} ${what} by ${who}`)
      results.push({ id, name, ok: true })
    } catch (e) {
      results.push({ id, name, ok: false, error: e instanceof AdsNotFound ? 'not_found' : e instanceof Error ? e.message : 'unknown error' })
    }
  }
  return results
}
