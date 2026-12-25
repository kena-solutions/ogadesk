import type { SupabaseClient } from '@supabase/supabase-js'

import { metaValue } from '@/lib/platform-config'

// Two brakes on marketing texts, both set by the platform admin and both off until set:
//   SMS_SEND_WINDOW  "08-20": only send between those local hours of the business's time zone.
//   SMS_HOURLY_CAP   a number: at most that many texts per workspace in any hour.

export function parseWindow(spec: string | undefined): { start: number; end: number } | null {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(spec ?? '')
  if (!m) return null
  const start = Number(m[1])
  const end = Number(m[2])
  return start < 24 && end <= 24 && start !== end ? { start, end } : null
}

function localClock(now: Date, timeZone: string): { hour: number; minute: number } {
  const read = (tz: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now)
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
    return { hour: get('hour'), minute: get('minute') }
  }
  try {
    return read(timeZone)
  } catch {
    return read('UTC')
  }
}

/** Milliseconds to wait before the window opens, or 0 when it is open now. */
export function msUntilOpen(now: Date, timeZone: string, window: { start: number; end: number }): number {
  const { hour, minute } = localClock(now, timeZone)
  const inside = window.start < window.end ? hour >= window.start && hour < window.end : hour >= window.start || hour < window.end
  if (inside) return 0
  const minutes = ((window.start - hour) * 60 - minute + 1440) % 1440 || 1440
  return minutes * 60_000
}

export interface SendGate { waitMs: number; reason: string; room: number }

/** How much of a chunk may go now. `room` is how many texts the hourly cap still allows (Infinity without a cap). */
export async function sendGate(db: SupabaseClient, accountId: string, now: Date = new Date()): Promise<SendGate | null> {
  const window = parseWindow(await metaValue('SMS_SEND_WINDOW', db))
  if (window) {
    const { data } = await db.from('accounts').select('timezone').eq('id', accountId).maybeSingle()
    const wait = msUntilOpen(now, (data as { timezone?: string | null } | null)?.timezone || 'UTC', window)
    if (wait > 0) return { waitMs: Math.min(wait, 3_600_000), reason: `Held until ${String(window.start).padStart(2, '0')}:00 in the business time zone`, room: 0 }
  }
  const cap = Number(await metaValue('SMS_HOURLY_CAP', db))
  if (Number.isFinite(cap) && cap > 0) {
    const { count } = await db.from('campaign_recipients').select('id', { count: 'exact', head: true })
      .eq('account_id', accountId).not('parts', 'is', null).gte('sent_at', new Date(now.getTime() - 3_600_000).toISOString())
    const room = Math.max(0, cap - (count ?? 0))
    if (room === 0) return { waitMs: 600_000, reason: 'Hourly sending limit reached; continuing shortly', room: 0 }
    return { waitMs: 300_000, reason: 'Hourly sending limit reached; continuing shortly', room }
  }
  return null
}
