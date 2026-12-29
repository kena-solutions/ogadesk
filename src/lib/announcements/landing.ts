import { BLOG_API_URL } from '@/lib/blog/api'
import { parseAnnouncements } from '.'

type Items = ReturnType<typeof parseAnnouncements>

const FRESH_MS = 60_000

/**
 * The public site's announcements, kept in the Worker's memory. The "page not found" screen is part of every
 * page Next renders, and it shows the banner, so asking the API each time made every page wait for it (about a
 * second: a call from one Worker to another is not cached by Cloudflare). Only a Worker that has no copy yet
 * waits; an old copy is shown at once and `later` refreshes it after the response.
 */
export function announcementsCache(load: () => Promise<Items>, now: () => number = Date.now) {
  let items: Items | null = null
  let at = 0
  const refresh = async () => {
    at = now()
    try {
      items = await load()
    } catch {
      // Keep what we have (nothing, the first time) and try again after the next minute.
      items ??= []
    }
  }
  return async (later: (task: () => Promise<void>) => void): Promise<Items> => {
    if (!items) await refresh()
    else if (now() - at >= FRESH_MS) {
      at = now() // one refresh, however many requests arrive meanwhile
      later(refresh)
    }
    return items ?? []
  }
}

async function load(): Promise<Items> {
  const res = await fetch(`${BLOG_API_URL}/announcements/landing`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(2500) })
  if (!res.ok) throw new Error(`announcements ${res.status}`)
  return parseAnnouncements(((await res.json()) as { data?: unknown }).data)
}

export const landingAnnouncements = announcementsCache(load)
