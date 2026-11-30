// Remember a booking we made: one row in the workspace's Appointments custom table (the sync watches it for the
// invitee's answer) and the contact's "next appointment" fields. Best effort: never throws.

import type { SupabaseClient } from '@supabase/supabase-js'

import { APPOINTMENTS_PACK } from '@/lib/field-packs/appointments'
import { contactBrief, contactOfConversation, setContactFields } from '@/lib/integrations/activity'
import type { BookingData, ExecContext } from '@/lib/integrations/context'
import { insertRow, listWhere, num, str } from '@/lib/integrations/records'

export const APPOINTMENT_STATUS = { needs_action: 'Pending', accepted: 'Accepted', declined: 'Declined', tentative: 'Tentative', cancelled: 'Cancelled' } as const
export type BookingResponse = keyof typeof APPOINTMENT_STATUS
/** Appointments table status labels back to our response values (Completed is the sync's own end state). */
export const RESPONSE_OF_STATUS: Record<string, BookingResponse> = Object.fromEntries(Object.entries(APPOINTMENT_STATUS).map(([k, v]) => [v, k as BookingResponse]))

export function appointmentValues(b: { title: string; contact_name: string | null; contact_phone: string | null; start: string; end: string; response: BookingResponse; meet_link: string | null; html_link: string | null; source: 'ai' | 'staff' }) {
  return {
    title: b.title,
    contact_name: b.contact_name,
    contact_phone: b.contact_phone,
    starts_at: b.start,
    ends_at: b.end,
    status: APPOINTMENT_STATUS[b.response],
    meet_link: b.meet_link,
    event_link: b.html_link,
    booked_by: b.source === 'ai' ? 'AI assistant' : 'Teammate',
  }
}

export async function recordBooking(db: SupabaseClient, integ: { id: string; calendarId: string; eventId: string }, ctx: ExecContext, d: BookingData): Promise<void> {
  try {
    const contactId = ctx.contactId ?? (await contactOfConversation(db, ctx.conversationId))
    const who = await contactBrief(db, contactId)
    const eventId = integ.eventId || crypto.randomUUID()
    const row = await insertRow(
      db,
      ctx.accountId,
      APPOINTMENTS_PACK,
      'appointments',
      {
        ...appointmentValues({ title: d.title, contact_name: who.name ?? d.customerName, contact_phone: who.phone, start: d.startIso, end: d.endIso, response: 'needs_action', meet_link: d.meetLink, html_link: d.htmlLink, source: ctx.source }),
        event_id: eventId,
        calendar_id: integ.calendarId,
        attendee_email: d.inviteEmail,
        timezone: d.timezone,
        integration_id: integ.id,
        conversation_id: ctx.conversationId ?? null,
        contact_id: contactId,
      },
      { field: 'event_id', value: eventId },
    )
    if (!row) console.error('[calendar] could not store the booking in the Appointments table')
    await refreshContactAppointments(db, ctx.accountId, contactId)
  } catch (e) {
    console.error('[calendar] recordBooking failed:', e instanceof Error ? e.message : e)
  }
}

/**
 * Bring a contact's appointment fields in line with their Appointments rows: the next upcoming one (and its status), the
 * last one that took place, and how many were booked. Contacts can then be filtered / segmented by them.
 */
export async function refreshContactAppointments(db: SupabaseClient, accountId: string, contactId: string | null, now = Date.now()): Promise<void> {
  if (!contactId) return
  try {
    const rows = await listWhere(db, accountId, 'appointments', { contact_id: contactId })
    const items = rows
      .map((r) => ({ start: str(r.data.starts_at), end: str(r.data.ends_at), status: str(r.data.status) ?? APPOINTMENT_STATUS.needs_action }))
      .filter((x): x is { start: string; end: string | null; status: string } => !!x.start)
    const live = (s: string) => s !== 'Cancelled' && s !== 'Declined'
    const upcoming = items.filter((x) => live(x.status) && x.status !== 'Completed' && new Date(x.start).getTime() >= now - 3_600_000).sort((a, b) => a.start.localeCompare(b.start))[0]
    const past = items.filter((x) => x.status === 'Completed' || (live(x.status) && new Date(x.start).getTime() < now)).sort((a, b) => b.start.localeCompare(a.start))[0]
    const latest = [...items].sort((a, b) => b.start.localeCompare(a.start))[0]
    await setContactFields(db, accountId, contactId, {
      next_appointment: upcoming?.start ?? '',
      appointment_status: (upcoming ?? latest)?.status ?? '',
      last_appointment: past?.start ?? '',
      appointments_booked: num(items.length),
    })
  } catch (e) {
    console.error('[calendar] refreshContactAppointments failed:', e instanceof Error ? e.message : e)
  }
}
