// Which provider serves payouts for a country: the admin's chosen payment instance (partner settings),
// otherwise the first enabled LIVE instance, by priority, whose provider can send there.

import type { SupabaseClient } from '@supabase/supabase-js'

import { decryptSecretsObject } from '@/lib/payments/secrets'
import { payoutProvider, type Bank, type PayoutContext, type PayoutProvider, type PayoutSupport } from './provider'

export interface PayoutRoute {
  instanceId: string
  provider: PayoutProvider
  support: PayoutSupport
  ctx: PayoutContext
}

type InstanceRow = { id: string; kind: string; config: Record<string, unknown> | null; secrets: string | null }

export async function payoutRoute(db: SupabaseClient, country: string | null, fetcher: typeof fetch = fetch): Promise<PayoutRoute | null> {
  if (!country) return null
  const { data, error } = await db.rpc('payout_instances')
  if (error) {
    console.error('[payouts] payout_instances failed:', error.message)
    return null
  }
  for (const row of (data ?? []) as InstanceRow[]) {
    const provider = payoutProvider(row.kind)
    const config = row.config ?? {}
    const support = provider?.support(config)
    if (!provider || !support || support.country !== country) continue
    try {
      return { instanceId: row.id, provider, support, ctx: { config, secrets: await decryptSecretsObject(row.secrets), fetch: fetcher } }
    } catch (e) {
      console.error('[payouts] could not read the keys of instance', row.id, e instanceof Error ? e.message : e)
    }
  }
  return null
}

const BANKS_TTL_MS = 60 * 60_000
const bankCache = new Map<string, { at: number; banks: Bank[] }>()

/** The provider's bank list, cached for an hour per instance. Throws what the provider throws. */
export async function payoutBanks(route: PayoutRoute, now = Date.now()): Promise<Bank[]> {
  const hit = bankCache.get(route.instanceId)
  if (hit && now - hit.at < BANKS_TTL_MS) return hit.banks
  const banks = await route.provider.listBanks(route.ctx)
  if (banks.length) bankCache.set(route.instanceId, { at: now, banks })
  return banks
}
