// Cron: look at upcoming bookings (rows of each workspace's Appointments table) that have an invitee and notice when
// they accept, decline, say maybe, or the event is deleted. The change is written to the row and the contact, and a line
// is added to the conversation. Once an event has ended its row becomes Completed, so the set we scan stays small.
// (Polling instead of Google push notifications: no public webhook and no channel renewal to look after.)

import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt } from '@/lib/whatsapp/encryption'
import { calendarAccessToken, getCalendarEvent, GoogleCalendarError } from '@/lib/ai/tools/executors/google-calendar'
import { addEventLine, contactBrief, setContactFields, type ActivityKind } from '@/lib/integrations/activity'
import { listActive, patchRow, str, type SystemRow } from '@/lib/integrations/records'
import { APPOINTMENT_STATUS, RESPONSE_OF_STATUS, type BookingResponse } from './bookings'

const KIND: Partial<Record<BookingResponse, ActivityKind>> = { accepted: 'appointment_accepted', declined: 'appointment_declined', tentative: 'appointment_tentative', cancelled: 'appointment_cancelled' }
const ACTIVE = [APPOINTMENT_STATUS.needs_action, APPOINTMENT_STATUS.accepted, APPOINTMENT_STATUS.tentative]

/** Google's answer for our invitee -> ours. */
export function responseOf(event: { status: string; attendees: { email: string; responseStatus: string }[] }, email: string): BookingResponse {
  if (event.status === 'cancelled') return 'cancelled'
  const a = event.attendees.find((x) => x.email.toLowerCase() === email.toLowerCase())
  switch (a?.responseStatus) {
    case 'accepted': return 'accepted'
    case 'declined': return 'declined'
    case 'tentative': return 'tentative'
    default: return 'needs_action'
  }
}

/** Events far in the future are checked rarely; near ones every run. */
export function dueNow(startAt: string, lastChecked: string | null, now: number): boolean {
  if (!lastChecked) return true
  const untilStart = new Date(startAt).getTime() - now
  const every = untilStart > 48 * 3_600_000 ? 60 * 60_000 : untilStart > 6 * 3_600_000 ? 15 * 60_000 : 0
  return now - new Date(lastChecked).getTime() >= every
}

/** What the sync needs from a row; null when a customer emptied one of the bookkeeping columns (that row is then skipped). */
export function bookingOf(row: SystemRow) {
  const d = row.data
  const eventId = str(d.event_id)
  const integrationId = str(d.integration_id)
  const email = str(d.attendee_email)
  const start = str(d.starts_at)
  const end = str(d.ends_at)
  if (!eventId || !integrationId || !email || !start || !end) return null
  return {
    row,
    eventId,
    integrationId,
    email,
    start,
    end,
    status: str(d.status) ?? APPOINTMENT_STATUS.needs_action,
    calendarId: str(d.calendar_id) ?? 'primary',
    title: str(d.title) ?? '',
    timezone: str(d.timezone),
    conversationId: str(d.conversation_id),
    contactId: str(d.contact_id),
    lastChecked: str(d.last_checked_at),
  }
}

export async function syncCalendarBookings(db: SupabaseClient, opts: { now?: number; limit?: number; fetch?: typeof fetch } = {}): Promise<{ checked: number; changed: number; completed: number }> {
  const now = opts.now ?? Date.now()
  const stamp = new Date(now).toISOString()
  const out = { checked: 0, changed: 0, completed: 0 }
  const rows = await listActive(db, 'appointments', ACTIVE, opts.limit ?? 40)
  const tokens = new Map<string, string | null>()
  for (const raw of rows) {
    const b = bookingOf(raw)
    if (!b) {
      console.warn('[calendar] skipping an appointment row with missing bookkeeping columns:', raw.id)
      continue
    }
    const accountId = raw.account_id
    try {
      // Finished: nothing more to learn, so it leaves the active set.
      if (new Date(b.end).getTime() < now - 3_600_000) {
        if (await patchRow(db, accountId, 'appointments', raw.id, { status: 'Completed', last_checked_at: stamp }, { onlyIfStatus: b.status })) out.completed += 1
        continue
      }
      if (!dueNow(b.start, b.lastChecked, now)) continue
      if (!tokens.has(b.integrationId)) {
        const { data: integ } = await db.from('integrations').select('secrets, status').eq('id', b.integrationId).maybeSingle()
        let token: string | null = null
        if (integ && integ.status === 'connected' && integ.secrets) {
          const refresh = (JSON.parse(decrypt(integ.secrets as string)) as { refresh_token?: string }).refresh_token
          token = await calendarAccessToken(db, b.integrationId, refresh, opts.fetch ?? fetch, now)
        }
        tokens.set(b.integrationId, token)
      }
      const token = tokens.get(b.integrationId)
      if (!token) continue
      let next: BookingResponse
      try {
        next = responseOf(await getCalendarEvent(token, b.calendarId, b.eventId, opts.fetch), b.email)
      } catch (e) {
        if (e instanceof GoogleCalendarError && (e.status === 404 || e.status === 410)) next = 'cancelled'
        else throw e
      }
      out.checked += 1
      const current = RESPONSE_OF_STATUS[b.status] ?? 'needs_action'
      if (next === current) {
        await patchRow(db, accountId, 'appointments', raw.id, { last_checked_at: stamp })
        continue
      }
      // Only the run that flips the stored status announces it (an overlapping run or an edit by hand sees no change).
      if (!(await patchRow(db, accountId, 'appointments', raw.id, { status: APPOINTMENT_STATUS[next], last_checked_at: stamp }, { onlyIfStatus: b.status }))) continue
      out.changed += 1
      const who = await contactBrief(db, b.contactId)
      await setContactFields(db, accountId, b.contactId, { appointment_status: APPOINTMENT_STATUS[next] })
      const kind = KIND[next]
      if (kind) await addEventLine(db, b.conversationId, kind, { name: who.name ?? b.email, title: b.title, start: b.start, tz: b.timezone })
    } catch (e) {
      console.error('[calendar] sync failed:', e instanceof Error ? e.message : e)
      await patchRow(db, accountId, 'appointments', raw.id, { last_checked_at: stamp })
    }
  }
  return out
}
