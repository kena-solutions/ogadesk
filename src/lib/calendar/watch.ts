// Google Calendar push notifications: Google calls our webhook when an event on the booking calendar changes, so an
// accepted invitation shows up in seconds. A channel lives about a week and carries no data, so: the webhook only
// triggers the normal booking sync, and the 5-minute cron registers / renews channels and still checks everything
// (it is the safety net if a push is ever missed).

import type { SupabaseClient } from '@supabase/supabase-js'

import { calendarAccessToken, gcal } from '@/lib/ai/tools/executors/google-calendar'
import { decrypt } from '@/lib/whatsapp/encryption'

export const PUSH_PATH = '/api/integrations/google/calendar-push'
const RENEW_BEFORE_MS = 24 * 3_600_000
const TTL_SECONDS = 6 * 24 * 3600

export interface WatchState {
  channel_id: string
  resource_id: string
  calendar_id: string
  expires_at: string
}

const enc = new TextEncoder()
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(`ogadesk-calendar-push-v1:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
}

/** The secret we give Google for a channel (it sends it back on every push): `<integration id>.<hmac>`. */
export async function channelToken(integrationId: string, secret: string): Promise<string> {
  return `${integrationId}.${hex(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(integrationId)))}`
}

/** The integration id when the token is ours; null otherwise. */
export async function verifyChannelToken(token: string | null, secret: string): Promise<string | null> {
  if (!token || !secret) return null
  const id = token.split('.')[0] ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const want = await channelToken(id, secret)
  if (want.length !== token.length) return null
  let diff = 0
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ token.charCodeAt(i)
  return diff === 0 ? id : null
}

/** Register a channel when there is none, the calendar changed, or it expires within a day. */
export function needsWatch(watch: Partial<WatchState> | null | undefined, calendarId: string, now: number): boolean {
  if (!watch?.channel_id || !watch.resource_id || !watch.expires_at) return true
  if (watch.calendar_id !== calendarId) return true
  return Date.parse(watch.expires_at) - now < RENEW_BEFORE_MS
}

export async function stopChannel(token: string, channelId: string, resourceId: string, f: typeof fetch = fetch): Promise<void> {
  try {
    await gcal(token, '/channels/stop', { method: 'POST', body: JSON.stringify({ id: channelId, resourceId }) }, f)
  } catch {
    // already expired or stopped: nothing to clean up
  }
}

/** Register / renew the push channel of every connected calendar. Best effort; never throws. */
export async function ensureWatches(db: SupabaseClient, origin: string, secret: string, opts: { now?: number; fetch?: typeof fetch } = {}): Promise<{ registered: number; failed: number }> {
  const now = opts.now ?? Date.now()
  const f = opts.fetch ?? fetch
  const out = { registered: 0, failed: 0 }
  if (!secret || !origin.startsWith('https://')) return out // Google only calls https addresses
  const { data } = await db.from('integrations').select('id, config, secrets').eq('kind', 'google_calendar').eq('status', 'connected')
  for (const row of (data ?? []) as { id: string; config: Record<string, unknown> | null; secrets: string | null }[]) {
    try {
      const config = row.config ?? {}
      const calendarId = typeof config.calendar_id === 'string' && config.calendar_id ? config.calendar_id : 'primary'
      const old = config.watch as WatchState | undefined
      if (!needsWatch(old, calendarId, now) || !row.secrets) continue
      const refresh = (JSON.parse(decrypt(row.secrets)) as { refresh_token?: string }).refresh_token
      const token = await calendarAccessToken(db, row.id, refresh, f, now)
      const channelId = crypto.randomUUID()
      const j = await gcal(
        token,
        `/calendars/${encodeURIComponent(calendarId)}/events/watch`,
        { method: 'POST', body: JSON.stringify({ id: channelId, type: 'web_hook', address: `${origin}${PUSH_PATH}`, token: await channelToken(row.id, secret), params: { ttl: String(TTL_SECONDS) } }) },
        f,
      )
      const watch: WatchState = {
        channel_id: channelId,
        resource_id: String(j.resourceId ?? ''),
        calendar_id: calendarId,
        expires_at: new Date(Number(j.expiration) || now + TTL_SECONDS * 1000).toISOString(),
      }
      await db.from('integrations').update({ config: { ...config, watch } }).eq('id', row.id)
      if (old?.channel_id && old.resource_id) await stopChannel(token, old.channel_id, old.resource_id, f)
      out.registered += 1
    } catch (e) {
      out.failed += 1
      console.error('[calendar] push registration failed:', e instanceof Error ? e.message : e)
    }
  }
  return out
}
