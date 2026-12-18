// ============================================================
// Customer promises: "I'll pay on Friday" found in a chat by the auto-tag scan, saved with a due time and reminded once.
// Pure helpers here (parse + date handling); the scan in auto-tag.ts saves them and /api/promises/cron reminds.
// ============================================================

export const PROMISE_TAG_NAME = 'Customer promise'
export const PROMISE_TAG_COLOR = '#f59e0b'
/** A promise given only a day is due at this hour, workspace time. */
const DEFAULT_HOUR = 9
const MAX_AHEAD_MS = 366 * 86_400_000
const MAX_PROMISES = 3

export interface RawPromise {
  what: string
  /** YYYY-MM-DD or YYYY-MM-DDTHH:mm, in the workspace's time zone. */
  due: string
  confidence: number
}

export interface ScanAnswer {
  tags: { tag: string; confidence: number; reason: string }[]
  summary: string
  promises: RawPromise[]
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)

function tagList(raw: unknown): ScanAnswer['tags'] {
  if (!Array.isArray(raw)) return []
  const out: ScanAnswer['tags'] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const tag = typeof o.tag === 'string' ? o.tag.trim() : ''
    const reason = typeof o.reason === 'string' ? o.reason.trim().slice(0, 200) : ''
    if (tag) out.push({ tag, confidence: num(o.confidence), reason })
  }
  return out
}

/**
 * The model's answer: `{ tags, summary, promises }`. Tolerates code fences and prose around it, and the older bare
 * tag array. Anything unusable gives an empty answer.
 */
export function parseScan(text: string): ScanAnswer {
  const empty: ScanAnswer = { tags: [], summary: '', promises: [] }
  const o1 = text.indexOf('{')
  const o2 = text.lastIndexOf('}')
  const a1 = text.indexOf('[')
  const a2 = text.lastIndexOf(']')
  // Whichever bracket opens first is the real answer (an object may itself contain arrays).
  if (o1 >= 0 && o2 > o1 && (a1 < 0 || o1 < a1)) {
    try {
      const raw = JSON.parse(text.slice(o1, o2 + 1)) as Record<string, unknown>
      const summary = typeof raw.summary === 'string' ? raw.summary.trim().slice(0, 600) : ''
      const promises: RawPromise[] = []
      if (Array.isArray(raw.promises)) {
        for (const p of raw.promises) {
          if (!p || typeof p !== 'object') continue
          const q = p as Record<string, unknown>
          const what = typeof q.what === 'string' ? q.what.trim().slice(0, 200) : ''
          const due = typeof q.due === 'string' ? q.due.trim() : ''
          if (what && due) promises.push({ what, due, confidence: num(q.confidence) })
        }
      }
      return { tags: tagList(raw.tags), summary, promises }
    } catch {
      return empty
    }
  }
  if (a1 >= 0 && a2 > a1) {
    try {
      return { ...empty, tags: tagList(JSON.parse(text.slice(a1, a2 + 1))) }
    } catch {
      return empty
    }
  }
  return empty
}

/** Offset (ms) of `zone` from UTC at the given instant. */
function zoneOffsetMs(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at)
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(at.getTime() / 1000) * 1000
}

/** "2026-12-21" or "2026-12-21T14:30" in `zone` as an ISO instant; null when it is not a real date or time. */
export function dueToIso(due: string, zone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(due)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const h = m[4] !== undefined ? Number(m[4]) : DEFAULT_HOUR
  const mi = m[5] !== undefined ? Number(m[5]) : 0
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null
  const asUtc = Date.UTC(y, mo - 1, d, h, mi)
  if (new Date(asUtc).getUTCDate() !== d) return null
  let tz = zone
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz })
  } catch {
    tz = 'UTC'
  }
  // Two passes settle the offset around daylight-saving changes.
  let t = asUtc - zoneOffsetMs(tz, new Date(asUtc))
  t = asUtc - zoneOffsetMs(tz, new Date(t))
  return new Date(t).toISOString()
}

export interface ResolvedPromise {
  what: string
  dueAt: string
  confidence: number
}

/** Keep promises that are in the future (and within a year), with a real date; at most three. */
export function resolvePromises(raw: RawPromise[], zone: string, now: Date = new Date()): ResolvedPromise[] {
  const out: ResolvedPromise[] = []
  for (const r of raw) {
    const dueAt = dueToIso(r.due, zone)
    if (!dueAt) continue
    const ms = new Date(dueAt).getTime()
    if (ms <= now.getTime() || ms - now.getTime() > MAX_AHEAD_MS) continue
    out.push({ what: r.what, dueAt, confidence: r.confidence })
    if (out.length >= MAX_PROMISES) break
  }
  return out
}

/** Today's date in the workspace zone as YYYY-MM-DD, plus the weekday name, for the prompt. */
export function todayInZone(zone: string, now: Date = new Date()): { date: string; weekday: string } {
  let tz = zone
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz })
  } catch {
    tz = 'UTC'
  }
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(now)
  return { date, weekday }
}
