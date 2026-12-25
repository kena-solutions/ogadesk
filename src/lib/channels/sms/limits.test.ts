import { describe, expect, it } from 'vitest'

import { msUntilOpen, parseWindow } from './limits'

describe('parseWindow', () => {
  it('reads "08-20" and rejects nonsense', () => {
    expect(parseWindow('08-20')).toEqual({ start: 8, end: 20 })
    expect(parseWindow('8 - 24')).toEqual({ start: 8, end: 24 })
    for (const bad of [undefined, '', 'off', '20-20', '25-3']) expect(parseWindow(bad)).toBeNull()
  })
})

describe('msUntilOpen', () => {
  const w = { start: 8, end: 20 }
  it('is 0 inside the window in the business time zone', () => {
    expect(msUntilOpen(new Date('2026-03-02T09:00:00Z'), 'Africa/Nairobi', w)).toBe(0) // 12:00 local
  })
  it('waits until 08:00 local when outside', () => {
    // 18:30 UTC = 21:30 Nairobi: 10h30m until 08:00
    expect(msUntilOpen(new Date('2026-03-02T18:30:00Z'), 'Africa/Nairobi', w)).toBe(10.5 * 3_600_000)
    // 03:00 UTC = 06:00 Nairobi: 2h
    expect(msUntilOpen(new Date('2026-03-02T03:00:00Z'), 'Africa/Nairobi', w)).toBe(2 * 3_600_000)
  })
  it('falls back to UTC for an unknown zone', () => {
    expect(msUntilOpen(new Date('2026-03-02T12:00:00Z'), 'Not/AZone', w)).toBe(0)
  })
})
