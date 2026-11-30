// The appointments and payments of one contact, shaped for the contact panel (one status row + a details dialog).
// Reads the Appointments / Payments custom-table rows by their hidden `contact_id`; hidden bookkeeping stays server-side.

import type { SupabaseClient } from '@supabase/supabase-js'

import { listWhere, num, str, type SystemRow } from '@/lib/integrations/records'

export interface AppointmentItem {
  id: string
  title: string
  startsAt: string | null
  endsAt: string | null
  timezone: string | null
  status: string
  lastUpdate: string | null
  meetLink: string | null
  eventLink: string | null
  inviteeEmail: string | null
  bookedBy: string | null
}
export interface PaymentItem {
  id: string
  reference: string
  amount: number
  currency: string
  description: string | null
  status: string
  paidAt: string | null
  checkoutUrl: string | null
  channel: string | null
  createdAt: string
}
export interface ContactRecords {
  appointments: AppointmentItem[]
  payments: PaymentItem[]
}

const LIMIT = 50

export const toAppointment = (r: SystemRow): AppointmentItem => ({
  id: r.id,
  title: str(r.data.title) ?? r.label ?? '',
  startsAt: str(r.data.starts_at),
  endsAt: str(r.data.ends_at),
  timezone: str(r.data.timezone),
  status: str(r.data.status) ?? 'Pending',
  lastUpdate: str(r.data.last_update),
  meetLink: str(r.data.meet_link),
  eventLink: str(r.data.event_link),
  inviteeEmail: str(r.data.attendee_email),
  bookedBy: str(r.data.booked_by),
})

export const toPayment = (r: SystemRow): PaymentItem => ({
  id: r.id,
  reference: str(r.data.reference) ?? r.label ?? '',
  amount: num(r.data.amount),
  currency: str(r.data.currency) ?? '',
  description: str(r.data.description),
  status: str(r.data.status) ?? 'Pending',
  paidAt: str(r.data.paid_at),
  checkoutUrl: str(r.data.checkout_url),
  channel: str(r.data.channel),
  createdAt: r.created_at,
})

/** Soonest upcoming appointment first, then the most recent past ones. */
export function sortAppointments(items: AppointmentItem[], now = Date.now()): AppointmentItem[] {
  const t = (a: AppointmentItem) => (a.startsAt ? Date.parse(a.startsAt) : 0)
  const upcoming = items.filter((a) => t(a) >= now).sort((a, b) => t(a) - t(b))
  const past = items.filter((a) => t(a) < now).sort((a, b) => t(b) - t(a))
  return [...upcoming, ...past]
}

export async function contactRecords(db: SupabaseClient, accountId: string, contactId: string): Promise<ContactRecords> {
  const [a, p] = await Promise.all([
    listWhere(db, accountId, 'appointments', { contact_id: contactId }, LIMIT),
    listWhere(db, accountId, 'payments', { contact_id: contactId }, LIMIT),
  ])
  return {
    appointments: sortAppointments(a.map(toAppointment)),
    payments: p.map(toPayment).sort((x, y) => y.createdAt.localeCompare(x.createdAt)),
  }
}
