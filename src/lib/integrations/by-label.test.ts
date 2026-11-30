import { describe, expect, it } from 'vitest'

import { byLabel } from './context'
import { appointmentValues } from '@/lib/calendar/bookings'
import { paymentValues } from '@/lib/paystack/requests'
import { argumentLines } from '@/components/integrations/delivery-detail-dialog'

describe('who made it', () => {
  it('uses the real name, else a generic label', () => {
    expect(byLabel({ source: 'staff', actorName: 'Azeez Olabode' })).toBe('Azeez Olabode')
    expect(byLabel({ source: 'ai', actorName: 'Support AI' })).toBe('Support AI')
    expect(byLabel({ source: 'staff', actorName: ' ' })).toBe('Teammate')
    expect(byLabel({ source: 'ai' })).toBe('AI assistant')
  })
  it('stores it on appointments and payments', () => {
    expect(appointmentValues({ title: 't', contact_name: null, contact_phone: null, start: 's', end: 'e', response: 'needs_action', meet_link: null, html_link: null, by: 'Azeez' }).booked_by).toBe('Azeez')
    expect(paymentValues({ reference: 'r', description: null, amount: 1, currency: 'NGN', checkout_url: null, by: 'Support AI' }, { name: null, phone: null }, 'pending').created_by).toBe('Support AI')
  })
  it('lists arguments as key/value lines', () => {
    expect(argumentLines({ a: 'x', n: 2 })).toEqual([{ key: 'a', value: 'x' }, { key: 'n', value: '2' }])
    expect(argumentLines(null)).toEqual([])
  })
})
