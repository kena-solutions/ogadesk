// Which catalog integrations the platform admin has made live (console key INTEGRATION_ENABLED_<ID>, 'true'/'false').
// No value = shown (coming-soon entries stay listed as the roadmap). 'false' hides the entry and blocks connecting it.
// Whether an entry can actually be connected is still the catalog's `status`; this flag is only the admin's off switch.

import type { SupabaseClient } from '@supabase/supabase-js'

import { metaValue, type IntegrationFlagKey } from '@/lib/platform-config'
import { CATALOG } from './catalog'

export const flagKey = (id: string): IntegrationFlagKey => `INTEGRATION_ENABLED_${id.toUpperCase()}`

export function isLive(flag: string | undefined): boolean {
  return flag !== 'false'
}

export async function liveMap(db: SupabaseClient): Promise<Record<string, boolean>> {
  const entries = await Promise.all(
    CATALOG.map(async (i) => [i.id, isLive(await metaValue(flagKey(i.id), db).catch(() => undefined))] as const),
  )
  return Object.fromEntries(entries)
}

/** For the connect/create routes: is this catalog id switched on? */
export async function integrationIsLive(id: string, db: SupabaseClient): Promise<boolean> {
  if (!CATALOG.some((i) => i.id === id)) return false
  return isLive(await metaValue(flagKey(id), db).catch(() => undefined))
}

/** `integrations.kind` -> catalog id (a kind maps to exactly one catalog entry). */
export function catalogIdForKind(kind: string): string | undefined {
  return CATALOG.find((i) => i.kind === kind)?.id
}
