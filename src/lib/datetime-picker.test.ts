import { describe, expect, it } from 'vitest'

import { addMonths, daysInMonth, monthCells, parseValue, timeSlots, weekdayOf } from './datetime-picker'

describe('datetime picker helpers', () => {
  it('parses date and datetime values and rejects impossible ones', () => {
    expect(parseValue('2026-11-30T15:00')).toEqual({ y: 2026, m: 11, d: 30, h: 15, mi: 0 })
    expect(parseValue('2026-11-30')).toEqual({ y: 2026, m: 11, d: 30, h: null, mi: null })
    expect(parseValue('2026-02-30')).toBeNull()
    expect(parseValue('')).toBeNull()
    expect(parseValue('garbage')).toBeNull()
  })
  it('knows month lengths and weekdays', () => {
    expect(daysInMonth(2028, 2)).toBe(29)
    expect(daysInMonth(2026, 2)).toBe(28)
    expect(weekdayOf(2026, 11, 30)).toBe(1) // Monday
  })
  it('lays out a month with leading blanks', () => {
    const cells = monthCells(2026, 11, 0) // 1 Nov 2026 is a Sunday
    expect(cells[0]).toBe(1)
    expect(cells).toHaveLength(30)
    expect(monthCells(2026, 11, 1).slice(0, 7)).toEqual([null, null, null, null, null, null, 1])
  })
  it('moves across year boundaries', () => {
    expect(addMonths(2026, 12, 1)).toEqual({ y: 2027, m: 1 })
    expect(addMonths(2026, 1, -1)).toEqual({ y: 2025, m: 12 })
  })
  it('lists times in steps', () => {
    expect(timeSlots(15)).toHaveLength(96)
    expect(timeSlots(30).slice(0, 3)).toEqual(['00:00', '00:30', '01:00'])
  })
})
