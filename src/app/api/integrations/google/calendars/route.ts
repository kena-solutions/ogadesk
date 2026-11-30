// GET /api/integrations/google/calendars?integration_id=… - the writable calendars of the connected Google account
// (for the booking-calendar picker; the UI shows it only when there is more than one). `listed: false` when Google
// would not list them (an older connection without the calendar-list scope): the UI then keeps the manual field.

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { calendarAccessToken } from '@/lib/ai/tools/executors/google-calendar'
import { writableCalendars } from '@/lib/integrations/google-calendars'
import { integrationError } from '@/lib/integrations/http'
import { decrypt } from '@/lib/whatsapp/encryption'

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const id = new URL(request.url).searchParams.get('integration_id') ?? ''
    const db = supabaseAdmin()
    const { data: integ } = await db.from('integrations').select('id, secrets').eq('id', id).eq('account_id', ctx.accountId).eq('kind', 'google_calendar').maybeSingle()
    if (!integ?.secrets) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    const refresh = (JSON.parse(decrypt(integ.secrets as string)) as { refresh_token?: string }).refresh_token
    const token = await calendarAccessToken(db, id, refresh, fetch, Date.now())
    const res = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=writer&maxResults=100', {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return NextResponse.json({ calendars: [], listed: false })
    return NextResponse.json({ calendars: writableCalendars(await res.json().catch(() => null)), listed: true })
  } catch (err) {
    return integrationError(err, 'GET /api/integrations/google/calendars')
  }
}
