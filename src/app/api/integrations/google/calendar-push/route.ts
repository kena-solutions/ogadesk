// POST /api/integrations/google/calendar-push - Google Calendar push notification (events.watch). Public, but only
// accepts the secret token we gave Google for that integration's channel. It carries no data: we just run the normal
// booking sync for that integration right away (acceptance, decline, move, cancel). The 5-minute cron stays the safety net.

import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { syncCalendarBookings } from '@/lib/calendar/sync'
import { verifyChannelToken, type WatchState } from '@/lib/calendar/watch'

export async function POST(request: Request) {
  const id = await verifyChannelToken(request.headers.get('x-goog-channel-token'), process.env.ENCRYPTION_KEY ?? '')
  if (!id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // The first call after registering is a handshake ("sync"): nothing changed.
  if (request.headers.get('x-goog-resource-state') === 'sync') return NextResponse.json({ ok: true })
  try {
    const db = supabaseAdmin()
    const { data } = await db.from('integrations').select('config, status').eq('id', id).maybeSingle()
    const watch = (data?.config as { watch?: WatchState } | null)?.watch
    // A channel we replaced (or an integration that was removed) is ignored.
    if (!data || data.status !== 'connected' || watch?.channel_id !== request.headers.get('x-goog-channel-id')) return NextResponse.json({ ok: true })
    await syncCalendarBookings(db, { onlyIntegrationId: id })
  } catch (e) {
    console.error('[calendar] push handling failed:', e instanceof Error ? e.message : e)
  }
  return NextResponse.json({ ok: true })
}
