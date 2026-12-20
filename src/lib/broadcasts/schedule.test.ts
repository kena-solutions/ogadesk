import { describe, expect, it } from 'vitest'
import { monthDaysFor, nextRun, upcomingRuns, zonedInstant, type RepeatRule } from './schedule'

const rule = (r: Partial<RepeatRule>): RepeatRule => ({ frequency: 'daily', weekdays: [], monthDay: null, time: '09:00', timezone: 'Africa/Lagos', ...r })
const iso = (d: Date | null) => d?.toISOString() ?? null
const at = (s: string) => new Date(s)

describe('zonedInstant', () => {
  it('turns wall-clock time into UTC', () => {
    expect(iso(zonedInstant('2026-12-21', '09:00', 'Africa/Lagos'))).toBe('2026-12-21T08:00:00.000Z')
    expect(iso(zonedInstant('2026-12-21', '09:00', 'UTC'))).toBe('2026-12-21T09:00:00.000Z')
  })
})

describe('nextRun', () => {
  it('runs later today, else tomorrow', () => {
    expect(iso(nextRun(rule({}), at('2026-12-20T07:00:00Z')))).toBe('2026-12-20T08:00:00.000Z')
    expect(iso(nextRun(rule({}), at('2026-12-20T08:00:00Z')))).toBe('2026-12-21T08:00:00.000Z')
  })

  it('keeps the wall-clock time across daylight saving', () => {
    const r = rule({ timezone: 'Europe/London' })
    expect(iso(nextRun(r, at('2026-03-28T10:00:00Z')))).toBe('2026-03-29T08:00:00.000Z')
    expect(iso(nextRun(r, at('2026-03-27T10:00:00Z')))).toBe('2026-03-28T09:00:00.000Z')
  })

  it('picks the chosen weekdays', () => {
    // 2026-12-20 is a Sunday.
    const runs = upcomingRuns(rule({ frequency: 'weekly', weekdays: [1, 4] }), at('2026-12-20T12:00:00Z'))
    expect(runs.map((d) => d.toISOString().slice(0, 10))).toEqual(['2026-12-21', '2026-12-24', '2026-12-28'])
  })

  it('never runs with no weekday', () => {
    expect(nextRun(rule({ frequency: 'weekly' }), at('2026-12-20T12:00:00Z'))).toBeNull()
  })

  it('uses the last day of a short month', () => {
    const runs = upcomingRuns(rule({ frequency: 'monthly', monthDay: 31 }), at('2027-01-31T12:00:00Z'))
    expect(runs.map((d) => d.toISOString().slice(0, 10))).toEqual(['2027-02-28', '2027-03-31', '2027-04-30'])
  })

  it('stops at the end date and after the last run', () => {
    expect(upcomingRuns(rule({ endsOn: '2026-12-22' }), at('2026-12-20T12:00:00Z'))).toHaveLength(2)
    expect(upcomingRuns(rule({ maxRuns: 2, runCount: 1 }), at('2026-12-20T12:00:00Z'))).toHaveLength(1)
  })
})

describe('monthDaysFor', () => {
  it('includes leap-day people on 28 February of other years', () => {
    expect(monthDaysFor('2027-02-28')).toEqual(['02-28', '02-29'])
    expect(monthDaysFor('2028-02-28')).toEqual(['02-28'])
    expect(monthDaysFor('2027-03-01')).toEqual(['03-01'])
  })
})
