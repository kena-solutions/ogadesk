// /api/integrations/google/calendars - the calendars of a connected Google account, for the integration page.
//   GET    ?integration_id=            every calendar the account can see, plus which ones are ticked and the default
//   PUT    { integration_id, calendar_ids, default_id }   save the ticked calendars (writable ones only) and the default
//   POST   { integration_id, name }    create a calendar (ticked automatically)
//   PATCH  { integration_id, calendar_id, name }          rename a calendar the person owns
//   DELETE { integration_id, calendar_id }                delete a calendar the person owns, in Google (never the primary)
// Admins only. Connections made before full calendar access can list and tick calendars; creating, renaming and
// deleting answer `needsReconnect: true` until the person connects Google again.

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { calendarAccessToken, calendarConfig, gcal, GoogleCalendarError, type UsedCalendar } from '@/lib/ai/tools/executors/google-calendar'
import { allCalendars, type CalendarEntry } from '@/lib/integrations/google-calendars'
import { integrationError, readJson } from '@/lib/integrations/http'
import { decrypt } from '@/lib/whatsapp/encryption'

type Db = ReturnType<typeof supabaseAdmin>
type Loaded = { db: Db; id: string; token: string; config: Record<string, unknown> }

/** The integration (must be this workspace's Google Calendar) with a fresh Google access token. */
async function load(accountId: string, id: string): Promise<Loaded | null> {
  const db = supabaseAdmin()
  const { data: integ } = await db.from('integrations').select('id, secrets, config').eq('id', id).eq('account_id', accountId).eq('kind', 'google_calendar').maybeSingle()
  if (!integ?.secrets) return null
  const refresh = (JSON.parse(decrypt(integ.secrets as string)) as { refresh_token?: string }).refresh_token
  const token = await calendarAccessToken(db, id, refresh, fetch, Date.now())
  return { db, id, token, config: (integ.config as Record<string, unknown> | null) ?? {} }
}

async function listCalendars(token: string): Promise<CalendarEntry[] | null> {
  try {
    return allCalendars(await gcal(token, '/users/me/calendarList?maxResults=250&showHidden=false', { method: 'GET' }, fetch))
  } catch (e) {
    if (e instanceof GoogleCalendarError) return null
    throw e
  }
}

const used = (c: CalendarEntry): UsedCalendar => ({ id: c.id, name: c.name, ...(c.primary ? { primary: true } : {}) })

/** The default's real id: an old connection stores the alias "primary". */
function resolveDefault(defaultId: string, list: CalendarEntry[]): string {
  return defaultId === 'primary' ? (list.find((c) => c.primary)?.id ?? defaultId) : defaultId
}

async function saveConfig(l: Loaded, calendars: UsedCalendar[], defaultId: string): Promise<void> {
  await l.db.from('integrations').update({ config: { ...l.config, calendars, calendar_id: defaultId } }).eq('id', l.id)
}

function notManageable(e: unknown): NextResponse | null {
  if (e instanceof GoogleCalendarError && e.status === 403) {
    return NextResponse.json({ error: 'Google needs to be connected again to manage calendars.', needsReconnect: true }, { status: 403 })
  }
  return null
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const l = await load(ctx.accountId, new URL(request.url).searchParams.get('integration_id') ?? '')
    if (!l) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    const list = await listCalendars(l.token)
    if (!list) return NextResponse.json({ calendars: [], listed: false, selected: [], defaultId: null })
    const cfg = calendarConfig(l.config)
    const defaultId = resolveDefault(cfg.calendar_id, list)
    const selected = cfg.calendars.map((c) => c.id).filter((id) => list.some((c) => c.id === id))
    // Nothing ticked yet (a connection from before this page existed): the one calendar in use is the ticked one.
    const ticked = selected.length > 0 ? selected : list.some((c) => c.id === defaultId) ? [defaultId] : []
    return NextResponse.json({ calendars: list, listed: true, selected: ticked, defaultId })
  } catch (err) {
    return integrationError(err, 'GET /api/integrations/google/calendars')
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    const l = await load(ctx.accountId, String(body.integration_id ?? ''))
    if (!l) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    const list = await listCalendars(l.token)
    if (!list) return NextResponse.json({ error: 'Google would not list the calendars.' }, { status: 502 })
    const ids = Array.isArray(body.calendar_ids) ? (body.calendar_ids as unknown[]).filter((x): x is string => typeof x === 'string') : []
    const chosen = list.filter((c) => c.canWrite && ids.includes(c.id))
    if (chosen.length === 0) return NextResponse.json({ error: 'Tick at least one calendar you can add events to.' }, { status: 400 })
    const wantedDefault = typeof body.default_id === 'string' ? body.default_id : ''
    const defaultId = chosen.some((c) => c.id === wantedDefault) ? wantedDefault : (chosen.find((c) => c.primary) ?? chosen[0]).id
    await saveConfig(l, chosen.map(used), defaultId)
    return NextResponse.json({ selected: chosen.map((c) => c.id), defaultId })
  } catch (err) {
    return integrationError(err, 'PUT /api/integrations/google/calendars')
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    const name = String(body.name ?? '').trim().slice(0, 100)
    if (!name) return NextResponse.json({ error: 'Give the calendar a name.' }, { status: 400 })
    const l = await load(ctx.accountId, String(body.integration_id ?? ''))
    if (!l) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    const cfg = calendarConfig(l.config)
    let created: Record<string, unknown>
    try {
      created = await gcal(l.token, '/calendars', { method: 'POST', body: JSON.stringify({ summary: name, timeZone: cfg.timezone }) }, fetch)
    } catch (e) {
      const r = notManageable(e)
      if (r) return r
      throw e
    }
    const id = String(created.id ?? '')
    if (!id) return NextResponse.json({ error: 'Google did not create the calendar.' }, { status: 502 })
    const list = (await listCalendars(l.token)) ?? []
    const current = cfg.calendars.length > 0 ? cfg.calendars : list.filter((c) => c.id === resolveDefault(cfg.calendar_id, list)).map(used)
    await saveConfig(l, [...current, { id, name }], resolveDefault(cfg.calendar_id, list))
    return NextResponse.json({ id })
  } catch (err) {
    return integrationError(err, 'POST /api/integrations/google/calendars')
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    const calendarId = String(body.calendar_id ?? '')
    const name = String(body.name ?? '').trim().slice(0, 100)
    if (!calendarId || !name) return NextResponse.json({ error: 'A calendar and a name are required.' }, { status: 400 })
    const l = await load(ctx.accountId, String(body.integration_id ?? ''))
    if (!l) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    const list = (await listCalendars(l.token)) ?? []
    const target = list.find((c) => c.id === calendarId)
    if (!target?.canManage) return NextResponse.json({ error: 'You can only rename calendars you own (not your primary calendar).' }, { status: 403 })
    try {
      await gcal(l.token, `/calendars/${encodeURIComponent(calendarId)}`, { method: 'PATCH', body: JSON.stringify({ summary: name }) }, fetch)
    } catch (e) {
      const r = notManageable(e)
      if (r) return r
      throw e
    }
    const cfg = calendarConfig(l.config)
    if (cfg.calendars.some((c) => c.id === calendarId)) {
      await saveConfig(l, cfg.calendars.map((c) => (c.id === calendarId ? { ...c, name } : c)), cfg.calendar_id)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return integrationError(err, 'PATCH /api/integrations/google/calendars')
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    const calendarId = String(body.calendar_id ?? '')
    const l = await load(ctx.accountId, String(body.integration_id ?? ''))
    if (!l || !calendarId) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    const list = (await listCalendars(l.token)) ?? []
    const target = list.find((c) => c.id === calendarId)
    if (!target?.canManage) return NextResponse.json({ error: 'You can only delete calendars you own (not your primary calendar).' }, { status: 403 })
    try {
      await gcal(l.token, `/calendars/${encodeURIComponent(calendarId)}`, { method: 'DELETE' }, fetch)
    } catch (e) {
      const r = notManageable(e)
      if (r) return r
      throw e
    }
    const cfg = calendarConfig(l.config)
    const remaining = cfg.calendars.filter((c) => c.id !== calendarId)
    const primaryId = list.find((c) => c.primary)?.id ?? 'primary'
    const defaultId = resolveDefault(cfg.calendar_id, list) === calendarId ? primaryId : cfg.calendar_id
    await saveConfig(l, remaining, defaultId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return integrationError(err, 'DELETE /api/integrations/google/calendars')
  }
}
