// A small per-isolate cache for the yes/no answers that guard the template routes (is email visible to this workspace,
// is SMS offered here). They change rarely, and each costs several queries, so a minute of staleness buys a faster page.

const TTL_MS = 60_000
const MAX = 500
const store = new Map<string, { until: number; value: boolean }>()

export async function cachedGate(key: string, check: () => Promise<boolean>, now = Date.now()): Promise<boolean> {
  const hit = store.get(key)
  if (hit && hit.until > now) return hit.value
  const value = await check()
  if (store.size >= MAX) store.delete(store.keys().next().value as string)
  store.set(key, { until: now + TTL_MS, value })
  return value
}

/** For tests. */
export const clearGateCache = () => store.clear()
