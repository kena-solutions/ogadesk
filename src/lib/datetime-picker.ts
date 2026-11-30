// Pure helpers for the DateTimePicker (src/components/ui/date-time-picker.tsx). Values are wall-clock text with no
// time zone: 'YYYY-MM-DD' (date mode) or 'YYYY-MM-DDTHH:mm' (datetime mode), the same shapes the native inputs use.

export const pad2 = (n: number) => String(n).padStart(2, '0')

export interface Parts {
  y: number
  m: number // 1-12
  d: number
  h: number | null
  mi: number | null
}

export function parseValue(v: string | null | undefined): Parts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(v ?? '')
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null
  return { y, m: mo, d, h: m[4] != null ? Number(m[4]) : null, mi: m[5] != null ? Number(m[5]) : null }
}

export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
export const dateText = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`
export const timeText = (h: number, mi: number) => `${pad2(h)}:${pad2(mi)}`
/** 0 = Sunday. */
export const weekdayOf = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay()

/** Time slots of a day in `step` minutes: ['00:00', '00:15', …]. */
export function timeSlots(step = 15): string[] {
  const out: string[] = []
  for (let t = 0; t < 24 * 60; t += step) out.push(timeText(Math.floor(t / 60), t % 60))
  return out
}

/** Calendar cells for a month: leading blanks (null) then 1..N, weeks start on `weekStart` (0 = Sunday, 1 = Monday). */
export function monthCells(y: number, m: number, weekStart = 0): (number | null)[] {
  const lead = (weekdayOf(y, m, 1) - weekStart + 7) % 7
  return [...Array<null>(lead).fill(null), ...Array.from({ length: daysInMonth(y, m) }, (_, i) => i + 1)]
}

export function addMonths(y: number, m: number, delta: number): { y: number; m: number } {
  const idx = y * 12 + (m - 1) + delta
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 }
}

/** Compare two values on the minute ('' / null sorts as "no bound"). */
export const isBefore = (a: string, b: string) => a < b
