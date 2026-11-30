import { describe, expect, it } from 'vitest'

import { bookingOf, dueNow, responseOf } from './sync'

describe('responseOf', () => {
  const ev = (status: string, attendees: { email: string; responseStatus: string }[]) => ({ status, attendees })
  it('reads our invitee\'s answer, ignoring case and other guests', () => {
    expect(responseOf(ev('confirmed', [{ email: 'owner@x.com', responseStatus: 'accepted' }, { email: 'Ada@X.com', responseStatus: 'accepted' }]), 'ada@x.com')).toBe('accepted')
    expect(responseOf(ev('confirmed', [{ email: 'ada@x.com', responseStatus: 'declined' }]), 'ada@x.com')).toBe('declined')
    expect(responseOf(ev('confirmed', [{ email: 'ada@x.com', responseStatus: 'tentative' }]), 'ada@x.com')).toBe('tentative')
    expect(responseOf(ev('confirmed', [{ email: 'ada@x.com', responseStatus: 'needsAction' }]), 'ada@x.com')).toBe('needs_action')
  })
  it('treats a deleted event as cancelled and a missing invitee as still waiting', () => {
    expect(responseOf(ev('cancelled', []), 'ada@x.com')).toBe('cancelled')
    expect(responseOf(ev('confirmed', []), 'ada@x.com')).toBe('needs_action')
  })
})

describe('dueNow', () => {
  const now = Date.parse('2026-12-01T10:00:00Z')
  it('always checks one that was never checked, and near events every run', () => {
    expect(dueNow('2026-12-03T10:00:00Z', null, now)).toBe(true)
    expect(dueNow('2026-12-01T12:00:00Z', '2026-12-01T09:59:00Z', now)).toBe(true)
  })
  it('checks far-away events rarely', () => {
    expect(dueNow('2026-12-20T10:00:00Z', '2026-12-01T09:30:00Z', now)).toBe(false)
    expect(dueNow('2026-12-20T10:00:00Z', '2026-12-01T08:30:00Z', now)).toBe(true)
    expect(dueNow('2026-12-02T10:00:00Z', '2026-12-01T09:50:00Z', now)).toBe(false) // within 48h, 15-minute spacing
  })
})

describe('bookingOf', () => {
  const base = { id: 'r1', account_id: 'a1', table_id: 't1', label: 'Consult', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' }
  const data = { event_id: 'ev1', integration_id: 'i1', attendee_email: 'ada@x.com', starts_at: '2026-12-02T10:00:00Z', ends_at: '2026-12-02T10:30:00Z', status: 'Accepted', title: 'Consult' }
  it('reads an Appointments row', () => {
    expect(bookingOf({ ...base, data })).toMatchObject({ eventId: 'ev1', integrationId: 'i1', email: 'ada@x.com', status: 'Accepted', calendarId: 'primary' })
  })
  it('skips a row a customer stripped of its bookkeeping (no event id, invitee or integration)', () => {
    for (const k of ['event_id', 'integration_id', 'attendee_email', 'starts_at', 'ends_at']) {
      const { [k]: _gone, ...rest } = data as Record<string, string>
      void _gone
      expect(bookingOf({ ...base, data: rest })).toBeNull()
    }
  })
})
