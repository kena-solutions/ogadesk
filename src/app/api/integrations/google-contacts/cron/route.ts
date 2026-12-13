import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { syncAllContacts } from '@/lib/google-contacts/sync'

/**
 * POST /api/integrations/google-contacts/cron: one slice of the two-way Google Contacts sync for every connected workspace.
 * Run by the Worker's 5-minute cron; needs the shared secret in `x-cron-secret`. It stops starting new work after about
 * 12 seconds (the cron may be cut off at about 30) and saves progress after every unit, so a big first sync simply
 * continues on the next tick.
 */
export async function POST(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const want = Buffer.from(expected)
  if (supplied.length !== want.length || !timingSafeEqual(supplied, want)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return NextResponse.json(await syncAllContacts(supabaseAdmin()))
}
