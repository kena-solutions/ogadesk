import { describe, expect, it } from 'vitest'

import { sortAppointments, toAppointment, toPayment, type AppointmentItem } from './contact-records'
import type { SystemRow } from './records'

const row = (data: Record<string, unknown>, extra: Partial<SystemRow> = {}): SystemRow =>
  ({ id: 'r1', account_id: 'a', table_id: 't', label: 'L', data, created_at: '2026-11-30T10:00:00Z', updated_at: '2026-11-30T10:00:00Z', ...extra }) as SystemRow

describe('contact records', () => {
  it('maps an appointment row and hides bookkeeping', () => {
    const a = toAppointment(row({ title: 'Call', starts_at: '2026-12-01T15:00:00Z', status: 'Accepted', meet_link: 'https://meet', event_id: 'secret' }))
    expect(a).toMatchObject({ title: 'Call', status: 'Accepted', meetLink: 'https://meet' })
    expect(JSON.stringify(a)).not.toContain('secret')
  })
  it('maps a payment row with defaults', () => {
    expect(toPayment(row({ reference: 'ref1', amount: '9300', currency: 'NGN' }))).toMatchObject({ reference: 'ref1', amount: 9300, status: 'Pending' })
  })
  it('puts the soonest upcoming appointment first, then recent past ones', () => {
    const mk = (id: string, startsAt: string): AppointmentItem => ({ ...toAppointment(row({ starts_at: startsAt })), id })
    const now = Date.parse('2026-12-01T00:00:00Z')
    const out = sortAppointments([mk('old', '2026-11-01T00:00:00Z'), mk('later', '2026-12-10T00:00:00Z'), mk('soon', '2026-12-02T00:00:00Z'), mk('recent', '2026-11-20T00:00:00Z')], now)
    expect(out.map((x) => x.id)).toEqual(['soon', 'later', 'recent', 'old'])
  })
})
