// When a repeating broadcast runs next. Pure (no database, safe in the browser): wall-clock rules in the
// workspace's time zone, turned into real instants so daylight-saving changes keep "09:00" at 09:00.

import { zonedDayKey } from '@/lib/ai/usage-days'

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'contact_date'
export const FREQUENCIES: readonly Frequency[] = ['daily', 'weekly', 'monthly', 'contact_date']

export interface RepeatRule {
  frequency: Frequency
  /** 0 = Sunday (weekly). */
  weekdays: number[]
  /** 1-31 (monthly); a month without that day uses its last one. */
  monthDay: number | null
  /** 'HH:mm' */
  time: string
  timezone: string
  /** Last day it may run, 'YYYY-MM-DD'. */
  endsOn?: string | null
  maxRuns?: number | null
  runCount?: number
}

/** 'YYYY-MM-DD' plus n days. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

const wallClock = new Map<string, Intl.DateTimeFormat>()
function offsetMs(instant: number, timeZone: string): number {
  let f = wallClock.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    wallClock.set(timeZone, f)
  }
  const parts = f.formatToParts(new Date(instant))
  const v = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute')) - Math.floor(instant / 60_000) * 60_000
}

/** The instant a wall-clock day + time happens in `timeZone`. A time skipped by a clock change lands just after it. */
export function zonedInstant(day: string, time: string, timeZone: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const asUtc = Date.UTC(y, m - 1, d, h, mi)
  const first = asUtc - offsetMs(asUtc, timeZone)
  const second = asUtc - offsetMs(first, timeZone)
  return new Date(second)
}

function runsOn(rule: RepeatRule, day: string): boolean {
  const [y, m, d] = day.split('-').map(Number)
  if (rule.frequency === 'weekly') return rule.weekdays.includes(new Date(Date.UTC(y, m - 1, d)).getUTCDay())
  if (rule.frequency === 'monthly') return d === Math.min(rule.monthDay ?? 1, daysInMonth(y, m))
  return true
}

/** The first run strictly after `after`, or null when the rule is finished (or can never match). */
export function nextRun(rule: RepeatRule, after: Date): Date | null {
  if (rule.maxRuns != null && (rule.runCount ?? 0) >= rule.maxRuns) return null
  const start = zonedDayKey(after, rule.timezone)
  // 62 days covers any weekly or monthly gap.
  for (let i = 0; i <= 62; i++) {
    const day = addDays(start, i)
    if (rule.endsOn && day > rule.endsOn) return null
    if (!runsOn(rule, day)) continue
    const at = zonedInstant(day, rule.time, rule.timezone)
    if (at.getTime() > after.getTime()) return at
  }
  return null
}

/** The next `count` runs, for the preview under the form. */
export function upcomingRuns(rule: RepeatRule, after: Date, count = 3): Date[] {
  const out: Date[] = []
  let from = after
  let runCount = rule.runCount ?? 0
  while (out.length < count) {
    const at = nextRun({ ...rule, runCount }, from)
    if (!at) break
    out.push(at)
    from = at
    runCount++
  }
  return out
}

/** 'MM-DD' values that count as "today" for a date field. 29 February is celebrated on the 28th in other years. */
export function monthDaysFor(day: string): string[] {
  const [y, m, d] = day.split('-').map(Number)
  const own = day.slice(5)
  return m === 2 && d === 28 && daysInMonth(y, 2) === 28 ? [own, '02-29'] : [own]
}

/** An instant as wall-clock 'YYYY-MM-DDTHH:mm' in `timeZone` (the format the date and time inputs use). */
export function wallTime(instant: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant)
  return `${zonedDayKey(instant, timeZone)}T${time}`
}
