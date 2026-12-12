import { describe, expect, it } from 'vitest'

import { parseFreeTimes, shiftDay } from './integration-actions'
import { inboxAction } from '@/lib/integrations/providers'

describe('free times', () => {
  it('reads the availability tool\'s lines into days and times', () => {
    const text = 'Free 30-minute slots, times in Africa/Lagos:\n2026-11-30 (Mon): 14:30, 16:00, 16:30\n2026-12-01 (Tue): fully booked'
    expect(parseFreeTimes(text)).toEqual([{ date: '2026-11-30', times: ['14:30', '16:00', '16:30'] }])
    expect(parseFreeTimes('No working days in that range')).toBeNull()
  })
  it('steps whole days across month and year ends', () => {
    expect(shiftDay('2026-11-30', 1)).toBe('2026-12-01')
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('form layout', () => {
  it('Book now puts Start, Duration and the free-times button on one row, name beside email, and hides the note', () => {
    const a = inboxAction('google_calendar', 'book_now')!
    expect(a.layout).toEqual([['title'], ['start', 'duration_minutes', '@freeTimes'], ['calendar_id'], ['customer_name', 'customer_email'], ['create_meet'], ['notes']])
    expect(a.fields.find((f) => f.name === 'notes')!.collapsed).toBe(true)
    expect(a.fields.find((f) => f.name === 'create_meet')!.prefill).toBe('default_true')
  })
  it('every layout name is a real field (or the free-times button), and every field is placed', () => {
    for (const [kind, key] of [['google_calendar', 'book_now'], ['paystack', 'payment_link']] as const) {
      const a = inboxAction(kind, key)!
      const placed = a.layout!.flat().filter((n) => n !== '@freeTimes')
      expect([...placed].sort()).toEqual(a.fields.map((f) => f.name).sort())
    }
  })
})
