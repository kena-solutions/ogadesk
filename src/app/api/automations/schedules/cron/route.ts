import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/automations/admin-client'
import { drainQueued, planSchedules } from '@/lib/automations/schedule-runner'

/** Under the cron caller's 50s limit, with room for the run in progress to finish. */
const DRAIN_MS = 35_000

/** Every minute: queue scheduled automations that are due, then work through the queue. */
export async function POST(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const wanted = Buffer.from(expected)
  if (supplied.length !== wanted.length || !timingSafeEqual(supplied, wanted)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const deadline = Date.now() + DRAIN_MS
  const db = supabaseAdmin()
  try {
    const queued = await planSchedules(db)
    const started = await drainQueued(db, deadline)
    return NextResponse.json({ queued, started })
  } catch (err) {
    console.error('[automations] schedules cron failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
