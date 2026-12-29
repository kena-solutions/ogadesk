// The email and SMS template lists, remembered between visits so the Templates page always has something to show:
// the last known rows appear at once, and a fresh copy replaces them when it arrives (stale-while-revalidate).
// Email and SMS are fetched independently. Nothing here is shared between workspaces.

export type TemplateListChannel = 'email' | 'sms'
export type ListResult<T> = { ok: true; rows: T[] } | { ok: false; status: number }

const cache = new Map<string, unknown[]>()
const inflight = new Map<string, Promise<ListResult<unknown>>>()
const key = (accountId: string, channel: TemplateListChannel) => `${accountId}:${channel}`

/** The last rows we saw for this workspace and channel, or null when there are none yet. */
export const cachedTemplates = <T,>(accountId: string | null | undefined, channel: TemplateListChannel): T[] | null =>
  accountId ? ((cache.get(key(accountId, channel)) as T[] | undefined) ?? null) : null

/** Fetches a list (one request at a time per workspace and channel) and remembers it when it worked. */
export function fetchTemplates<T>(accountId: string, channel: TemplateListChannel): Promise<ListResult<T>> {
  const k = key(accountId, channel)
  const running = inflight.get(k)
  if (running) return running as Promise<ListResult<T>>
  const p = fetch(`/api/templates/${channel}`, { cache: 'no-store' })
    .then(async (r): Promise<ListResult<unknown>> => {
      if (!r.ok) return { ok: false, status: r.status }
      const rows = ((await r.json()) as { templates: unknown[] }).templates ?? []
      cache.set(k, rows)
      return { ok: true, rows }
    })
    .catch((): ListResult<unknown> => ({ ok: false, status: 0 }))
    .finally(() => void inflight.delete(k))
  inflight.set(k, p)
  return p as Promise<ListResult<T>>
}

/** Starts both lists loading ahead of the page (hover over the Templates link), so they are ready when it opens. */
export function prefetchTemplates(accountId: string | null | undefined, channels: { email: boolean; sms: boolean }) {
  if (!accountId) return
  if (channels.email) void fetchTemplates(accountId, 'email')
  if (channels.sms) void fetchTemplates(accountId, 'sms')
}

/** For tests. */
export const clearTemplateLists = () => (cache.clear(), inflight.clear())
