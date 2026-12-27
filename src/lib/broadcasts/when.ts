// The "Now / Later / Repeat" choice in the broadcast wizard: its state, and how it maps to and from what is stored.

import type { When } from '@/lib/broadcasts/manage'
import { addDays, nextRun, wallTime, zonedInstant, type Frequency, type RepeatRule } from '@/lib/broadcasts/schedule'
import type { ScheduleRow } from '@/lib/broadcasts/scheduler'

export interface WhenState {
  mode: 'now' | 'later' | 'repeat'
  /** Later: the day and time, separately, in the workspace's time zone. */
  date: string
  time: string
  frequency: Frequency
  weekdays: number[]
  monthDay: number
  repeatTime: string
  dateFieldId: string
  daysBefore: number
  ends: 'never' | 'date' | 'count'
  endsOn: string
  maxRuns: number
}

export function defaultWhen(timeZone: string, now: Date = new Date()): WhenState {
  const [today] = wallTime(now, timeZone).split('T')
  const tomorrow = addDays(today, 1)
  const [y, m, d] = tomorrow.split('-').map(Number)
  return {
    mode: 'now',
    date: tomorrow,
    time: '09:00',
    frequency: 'weekly',
    weekdays: [new Date(Date.UTC(y, m - 1, d)).getUTCDay()],
    monthDay: d,
    repeatTime: '09:00',
    dateFieldId: '',
    daysBefore: 0,
    ends: 'never',
    endsOn: addDays(today, 90),
    maxRuns: 10,
  }
}

export function ruleFromWhen(w: WhenState, timeZone: string, runCount = 0): RepeatRule {
  return {
    frequency: w.frequency,
    weekdays: w.weekdays,
    monthDay: w.monthDay,
    time: w.repeatTime,
    timezone: timeZone,
    endsOn: w.ends === 'date' ? w.endsOn : null,
    // "After N sends" means nothing for birthdays: a day with nobody would count.
    maxRuns: w.ends === 'count' && w.frequency !== 'contact_date' ? w.maxRuns : null,
    runCount,
  }
}

/** Why the form cannot be submitted yet, or null. */
export function whenProblem(w: WhenState, timeZone: string, now: Date = new Date(), minLeadMinutes = 0): 'errPast' | 'errSoon' | 'errNoRuns' | 'errDateField' | 'errInvalid' | null {
  if (w.mode === 'now') return null
  if (w.mode === 'later') {
    if (!w.date || !w.time) return 'errInvalid'
    const at = zonedInstant(w.date, w.time, timeZone).getTime()
    if (at < now.getTime()) return 'errPast'
    return at < now.getTime() + minLeadMinutes * 60_000 ? 'errSoon' : null
  }
  if (!w.repeatTime) return 'errInvalid'
  if (w.frequency === 'contact_date' && !w.dateFieldId) return 'errDateField'
  return nextRun(ruleFromWhen(w, timeZone), now) ? null : 'errNoRuns'
}

export function whenPayload(w: WhenState): When {
  if (w.mode !== 'repeat') return { mode: 'later', at: `${w.date}T${w.time}` }
  return {
    mode: 'repeat',
    frequency: w.frequency,
    weekdays: w.weekdays,
    monthDay: w.monthDay,
    time: w.repeatTime,
    dateFieldId: w.dateFieldId || null,
    daysBefore: w.daysBefore,
    endsOn: w.ends === 'date' ? w.endsOn : null,
    maxRuns: w.ends === 'count' && w.frequency !== 'contact_date' ? w.maxRuns : null,
  }
}

export function whenFromScheduled(scheduledAt: string, timeZone: string): WhenState {
  const [date, time] = wallTime(new Date(scheduledAt), timeZone).split('T')
  return { ...defaultWhen(timeZone), mode: 'later', date, time }
}

export function whenFromSchedule(s: ScheduleRow, timeZone: string): WhenState {
  const base = defaultWhen(timeZone)
  return {
    ...base,
    mode: 'repeat',
    frequency: s.frequency,
    weekdays: s.weekdays?.length ? s.weekdays : base.weekdays,
    monthDay: s.month_day ?? base.monthDay,
    repeatTime: s.send_time,
    dateFieldId: s.date_field_id ?? '',
    daysBefore: s.days_before,
    ends: s.ends_on ? 'date' : s.max_runs ? 'count' : 'never',
    endsOn: s.ends_on ?? base.endsOn,
    maxRuns: s.max_runs ?? base.maxRuns,
  }
}

/** The ISO time a "later" choice means, or undefined for "now" (what the SMS and email campaign requests take). */
export function scheduledAtOf(w: WhenState, timeZone: string): string | undefined {
  return w.mode === 'later' ? zonedInstant(w.date, w.time, timeZone).toISOString() : undefined
}
