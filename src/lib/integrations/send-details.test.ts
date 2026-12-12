import { describe, expect, it } from 'vitest'

import { appointmentCancelledMessage, appointmentUpdatedMessage, bookingMessage, paymentMessage } from './send-details'
import type { BookingData, PaymentData } from './context'

const booking: BookingData = {
  kind: 'booking', title: 'Consultation', startIso: '2026-11-30T14:00:00Z', endIso: '2026-11-30T14:40:00Z', timezone: 'Africa/Lagos', minutes: 40,
  localDate: '2026-11-30', localTime: '15:00', meetLink: null, htmlLink: 'https://www.google.com/calendar/event?eid=x', inviteEmail: 'a@b.com', customerName: 'Ada',
}

describe('booking message', () => {
  it('states the title, time zone and length, with no meeting line when there is no link', () => {
    const m = bookingMessage(booking, 'en')
    expect(m).toContain('Consultation')
    expect(m).toContain('15:00 (Africa/Lagos), 40 min')
    expect(m).toContain('a@b.com')
    expect(m).not.toContain('Join the meeting')
  })
  it('adds the meeting link when there is one, and drops the invitation line without an email', () => {
    const m = bookingMessage({ ...booking, meetLink: 'https://meet.google.com/abc-defg-hij', inviteEmail: null }, 'en')
    expect(m).toContain('Join the meeting: https://meet.google.com/abc-defg-hij')
    expect(m).not.toContain('invitation')
  })
  it('speaks the teammate\'s language and falls back to English', () => {
    expect(bookingMessage(booking, 'fr')).toContain('Votre rendez-vous est confirmé')
    expect(bookingMessage(booking, 'pt-BR')).toContain('Seu agendamento')
    expect(bookingMessage(booking, 'xx')).toContain('Your appointment is booked')
  })
})

describe('payment message', () => {
  it('includes the amount, what it is for, and the checkout link', () => {
    const d: PaymentData = { kind: 'payment', link: 'https://checkout.paystack.com/abc', reference: 'ogd_1', amount: 15000, currency: 'NGN', description: 'Consultation' }
    const m = paymentMessage(d, 'en')
    expect(m).toContain('Consultation')
    expect(m).toContain('15,000')
    expect(m).toContain('https://checkout.paystack.com/abc')
  })
})

describe('appointment change messages', () => {
  it('says the appointment was updated with the new time', () => {
    const m = appointmentUpdatedMessage(booking, 'en')
    expect(m).toContain('Your appointment was updated: Consultation')
    expect(m).toContain('15:00 (Africa/Lagos), 40 min')
  })
  it('says it was cancelled and which time', () => {
    const m = appointmentCancelledMessage(booking, 'en')
    expect(m).toContain('Your appointment was cancelled: Consultation')
    expect(m).toContain('15:00 (Africa/Lagos)')
  })
  it('uses the teammate\'s language and falls back to English', () => {
    expect(appointmentUpdatedMessage(booking, 'es')).toContain('Tu cita fue actualizada')
    expect(appointmentCancelledMessage(booking, 'xx')).toContain('was cancelled')
  })
})
