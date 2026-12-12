// /api/integrations/contact-records/[id] - change or remove one appointment from the contact panel.
//   PATCH  { title?, date: YYYY-MM-DD, time: HH:mm, duration_minutes } - date/time are wall-clock in the appointment's time zone.
//   DELETE                                                              - removes the Google Calendar event and the row.
// Google is changed first: if it fails the row is left untouched, so the panel never disagrees with the calendar.

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { calendarAccessToken, deleteCalendarEvent, formatLocal, GoogleCalendarError, patchCalendarEvent, zonedToUtc } from '@/lib/ai/tools/executors/google-calendar'
import { APPOINTMENT_STATUS, refreshContactAppointments } from '@/lib/calendar/bookings'
import { integrationError, readJson } from '@/lib/integrations/http'
import { deleteRow, patchRow, str } from '@/lib/integrations/records'
import { appointmentCancelledMessage, appointmentUpdatedMessage } from '@/lib/integrations/send-details'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { sendMessageToConversation, SendMessageError } from '@/lib/whatsapp/send-message'

interface Found {
  id: string
  data: Record<string, unknown>
}

async function loadAppointment(db: SupabaseClient, accountId: string, id: string): Promise<Found | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data: row } = await db.from('custom_records').select('id, table_id, data').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!row) return null
  const { data: table } = await db.from('custom_tables').select('key').eq('id', row.table_id as string).eq('account_id', accountId).maybeSingle()
  if (table?.key !== 'appointments') return null
  return { id: row.id as string, data: (row.data ?? {}) as Record<string, unknown> }
}

/** Google access for the calendar this appointment was booked in, or an error response. */
async function calendarFor(db: SupabaseClient, accountId: string, a: Found) {
  const integrationId = str(a.data.integration_id)
  const eventId = str(a.data.event_id)
  if (!integrationId || !eventId) return { error: NextResponse.json({ error: 'This appointment is not linked to a calendar event.' }, { status: 409 }) }
  const { data: integ } = await db.from('integrations').select('id, status, secrets').eq('id', integrationId).eq('account_id', accountId).maybeSingle()
  if (!integ || integ.status !== 'connected' || !integ.secrets) return { error: NextResponse.json({ error: 'The calendar is not connected.' }, { status: 409 }) }
  let refresh: string | undefined
  try {
    refresh = (JSON.parse(decrypt(integ.secrets as string)) as { refresh_token?: string }).refresh_token
  } catch {
    refresh = undefined
  }
  const token = await calendarAccessToken(db, integrationId, refresh, fetch, Date.now())
  return { token, calendarId: str(a.data.calendar_id) ?? 'primary', eventId }
}

/** Optional heads-up to the customer in the chat the teammate is looking at. A failure never undoes the change. */
async function tellCustomer(db: SupabaseClient, accountId: string, userId: string, body: Record<string, unknown> | null, text: () => string): Promise<{ ok: boolean; error?: string } | null> {
  const conversationId = typeof body?.conversation_id === 'string' ? body.conversation_id : ''
  if (body?.send_to_chat !== true || !/^[0-9a-f-]{36}$/i.test(conversationId)) return null
  const { data: conv } = await db.from('conversations').select('id').eq('id', conversationId).eq('account_id', accountId).maybeSingle()
  if (!conv) return null
  try {
    await sendMessageToConversation(db, accountId, { conversationId, messageType: 'text', contentText: text(), senderId: userId, pauseAi: false })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof SendMessageError || e instanceof Error ? e.message : 'The message could not be sent.' }
  }
}

const localeOf = (body: Record<string, unknown> | null) => (typeof body?.locale === 'string' && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(body.locale) ? body.locale : 'en')

type Params = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('agent')
    const rl = checkRateLimit(`appointmentEdit:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const { id } = await params
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })

    const date = typeof body.date === 'string' ? body.date : ''
    const time = typeof body.time === 'string' ? body.time : ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return NextResponse.json({ error: 'A valid date and time are required.' }, { status: 400 })
    const minutes = Math.min(480, Math.max(5, Math.floor(Number(body.duration_minutes) || 0)))
    if (!Number.isFinite(minutes) || minutes < 5) return NextResponse.json({ error: 'A valid duration is required.' }, { status: 400 })
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : ''

    const db = supabaseAdmin()
    const a = await loadAppointment(db, ctx.accountId, id)
    if (!a) return NextResponse.json({ error: 'Appointment not found.' }, { status: 404 })
    const status = str(a.data.status)

    const tz = str(a.data.timezone) ?? 'Africa/Lagos'
    let start: number
    try {
      start = zonedToUtc(date, time, tz)
    } catch {
      return NextResponse.json({ error: 'A valid date and time are required.' }, { status: 400 })
    }
    if (!Number.isFinite(start)) return NextResponse.json({ error: 'A valid date and time are required.' }, { status: 400 })
    const end = start + minutes * 60_000

    const cal = await calendarFor(db, ctx.accountId, a)
    if ('error' in cal) return cal.error
    try {
      await patchCalendarEvent(cal.token, cal.calendarId, cal.eventId, { title: title || undefined, startIso: new Date(start).toISOString(), endIso: new Date(end).toISOString(), timezone: tz })
    } catch (e) {
      // The event is already gone from Google (deleted there): keep our record in step instead of failing.
      if (!(e instanceof GoogleCalendarError && (e.status === 404 || e.status === 410))) throw e
    }

    const values: Record<string, unknown> = { starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString() }
    if (title) values.title = title
    // Moved to a future time: it is a live booking again, so the sync should track it.
    if (start > Date.now() && (status === 'Completed' || status === 'Cancelled' || status === 'Declined')) values.status = APPOINTMENT_STATUS.needs_action
    const ok = await patchRow(db, ctx.accountId, 'appointments', a.id, values)
    await refreshContactAppointments(db, ctx.accountId, str(a.data.contact_id))
    const sent = await tellCustomer(db, ctx.accountId, ctx.userId, body, () =>
      appointmentUpdatedMessage({ title: title || str(a.data.title) || '', localDate: date, localTime: time, timezone: tz, minutes, meetLink: str(a.data.meet_link) }, localeOf(body)),
    )
    return NextResponse.json({ ok, sent })
  } catch (err) {
    return integrationError(err, 'PATCH /api/integrations/contact-records/[id]')
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('agent')
    const rl = checkRateLimit(`appointmentDelete:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const { id } = await params
    const body = await readJson(request).catch(() => null)

    const db = supabaseAdmin()
    const a = await loadAppointment(db, ctx.accountId, id)
    if (!a) return NextResponse.json({ error: 'Appointment not found.' }, { status: 404 })

    // A finished appointment is only history: remove the row, leave the calendar alone.
    if (str(a.data.status) !== 'Completed' && str(a.data.event_id)) {
      const cal = await calendarFor(db, ctx.accountId, a)
      if ('error' in cal) return cal.error
      await deleteCalendarEvent(cal.token, cal.calendarId, cal.eventId)
    }
    const ok = await deleteRow(db, ctx.accountId, 'appointments', a.id)
    await refreshContactAppointments(db, ctx.accountId, str(a.data.contact_id))
    const tz = str(a.data.timezone) ?? 'Africa/Lagos'
    const startMs = Date.parse(str(a.data.starts_at) ?? '')
    const sent = ok && str(a.data.status) !== 'Completed' && Number.isFinite(startMs)
      ? await tellCustomer(db, ctx.accountId, ctx.userId, body, () => appointmentCancelledMessage({ title: str(a.data.title) ?? '', ...(({ date, time }) => ({ localDate: date, localTime: time }))(formatLocal(startMs, tz)), timezone: tz }, localeOf(body)))
      : null
    return NextResponse.json({ ok, sent })
  } catch (err) {
    return integrationError(err, 'DELETE /api/integrations/contact-records/[id]')
  }
}
