// When a performance report is due for a workspace, and what period it covers. Pure.

import { zonedDayKey } from '@/lib/ai/usage-days'
import { addDays, zonedInstant } from '@/lib/broadcasts/schedule'

export type ReportKind = 'weekly' | 'monthly'

export interface ReportSettings {
  weekly_enabled: boolean
  /** 0 = Sunday. */
  weekly_days: number[]
  monthly_enabled: boolean
  monthly_day: number
  /** 1 = January: the months a monthly report is sent in. */
  months: number[]
  send_hour: number
  weekly_sections: string[]
  monthly_sections: string[]
  intro: string
  test_account_id: string | null
  test_email: string | null
  test_kind: ReportKind | null
  test_requested_at: string | null
}

export interface ReportPeriod {
  kind: ReportKind
  /** The local day the period ends on (that day is not included): the key that stops a second send. */
  periodEnd: string
  previous: Date
  from: Date
  to: Date
}

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()
/** The first day of the month `back` months before the month of `day`. */
const monthStart = (day: string, back: number) => {
  const [y, m] = day.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1 - back, 1)).toISOString().slice(0, 10)
}
const hourIn = (now: Date, timeZone: string) => Number(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit' }).format(now))

function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return timeZone
  } catch {
    return 'UTC'
  }
}

/** Since the previous chosen weekday; with one day chosen, that is a week. */
export function weeklyPeriod(today: string, days: number[], timeZone: string): ReportPeriod {
  let back = 1
  while (back < 7 && days.length && !days.includes(weekday(addDays(today, -back)))) back++
  const start = addDays(today, -back)
  const at = (d: string) => zonedInstant(d, '00:00', timeZone)
  return { kind: 'weekly', periodEnd: today, previous: at(addDays(start, -back)), from: at(start), to: at(today) }
}

/** The calendar month before the one `today` is in. */
export function monthlyPeriod(today: string, timeZone: string): ReportPeriod {
  const at = (d: string) => zonedInstant(d, '00:00', timeZone)
  return { kind: 'monthly', periodEnd: monthStart(today, 0), previous: at(monthStart(today, 2)), from: at(monthStart(today, 1)), to: at(monthStart(today, 0)) }
}

/**
 * What should go out to a workspace in `timeZone` now. From the send hour to the end of that local day, so a
 * missed run is made up; `report_sends` stops the same period going twice.
 */
export function dueReports(settings: ReportSettings, timeZone: string, now: Date): ReportPeriod[] {
  const zone = safeZone(timeZone)
  if (hourIn(now, zone) < settings.send_hour) return []
  const today = zonedDayKey(now, zone)
  const due: ReportPeriod[] = []
  if (settings.weekly_enabled && settings.weekly_days.includes(weekday(today))) due.push(weeklyPeriod(today, settings.weekly_days, zone))
  const [, month, day] = today.split('-').map(Number)
  if (settings.monthly_enabled && day === settings.monthly_day && settings.months.includes(month!)) due.push(monthlyPeriod(today, zone))
  return due
}
