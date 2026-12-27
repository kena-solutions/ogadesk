import { describe, expect, it } from 'vitest'

import { defaultWhen, scheduledAtOf, whenProblem } from '@/lib/broadcasts/when'

const NOW = new Date('2026-12-27T12:00:00Z')
const LAGOS = 'Africa/Lagos' // UTC+1, no daylight saving

describe('whenProblem lead time', () => {
  const later = (time: string) => ({ ...defaultWhen(LAGOS, NOW), mode: 'later' as const, date: '2026-12-27', time })

  it('is fine for now, whatever the lead', () => {
    expect(whenProblem(defaultWhen(LAGOS, NOW), LAGOS, NOW, 5)).toBeNull()
  })
  it('refuses the past', () => {
    expect(whenProblem(later('12:00'), LAGOS, NOW, 5)).toBe('errPast') // 12:00 Lagos is 11:00Z
  })
  it('refuses a time under the lead', () => {
    expect(whenProblem(later('13:03'), LAGOS, NOW, 5)).toBe('errSoon') // 12:03Z
  })
  it('accepts a time past the lead', () => {
    expect(whenProblem(later('13:10'), LAGOS, NOW, 5)).toBeNull()
  })
  it('has no lead unless asked (WhatsApp)', () => {
    expect(whenProblem(later('13:01'), LAGOS, NOW)).toBeNull()
  })
})

describe('scheduledAtOf', () => {
  it('is nothing for now', () => {
    expect(scheduledAtOf(defaultWhen(LAGOS, NOW), LAGOS)).toBeUndefined()
  })
  it('is the workspace wall time as UTC', () => {
    expect(scheduledAtOf({ ...defaultWhen(LAGOS, NOW), mode: 'later', date: '2026-12-28', time: '09:00' }, LAGOS)).toBe('2026-12-28T08:00:00.000Z')
  })
})
