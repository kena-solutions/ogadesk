import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from './admin-client'

// The in-app assistant's display name = the admin's default persona name (admin console → Platform settings → AI),
// read through public.ai_public_name() (name only; safe to expose). Nothing hardcodes it: the dashboard, the chat
// prompt, the marketing footer and the product page all call getAssistantName().
//
// Speed: a module-level TTL cache (same approach as loadPlatformPrompt) - at most one tiny RPC per minute per isolate,
// concurrent callers share one in-flight request, and an error keeps serving the last good name. Not using Next's
// `use cache`: cacheComponents is off in this app and it deploys to Cloudflare via OpenNext.

export const FALLBACK_ASSISTANT_NAME = 'Oga'
export const ASSISTANT_NAME_TTL_MS = 60_000

let cache: { value: string; expiresAt: number } | null = null
let inflight: Promise<string> | null = null

export function invalidateAssistantName(): void {
  cache = null
  inflight = null
}

export async function getAssistantName(db: () => SupabaseClient = supabaseAdmin, now: () => number = Date.now): Promise<string> {
  if (cache && cache.expiresAt > now()) return cache.value
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const { data, error } = await db().rpc('ai_public_name')
      if (error) throw new Error(error.message)
      const name = typeof data === 'string' && data.trim() ? data.trim().slice(0, 80) : FALLBACK_ASSISTANT_NAME
      cache = { value: name, expiresAt: now() + ASSISTANT_NAME_TTL_MS }
      return name
    } catch (e) {
      console.error('[ai] assistant name lookup failed:', e instanceof Error ? e.message : e)
      // Keep the last good value a little longer, so a database blip never flips the name back to the fallback.
      const value = cache?.value ?? FALLBACK_ASSISTANT_NAME
      cache = { value, expiresAt: now() + 10_000 }
      return value
    } finally {
      inflight = null
    }
  })()
  return inflight
}
