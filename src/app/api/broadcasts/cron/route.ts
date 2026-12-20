import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { runBroadcastTick } from '@/lib/broadcasts/scheduler'

export const maxDuration = 60

/**
 * POST /api/broadcasts/cron: send what is due. Run every minute by the Worker's cron; needs the shared
 * secret in `x-cron-secret` (AUTOMATION_CRON_SECRET), like the other cron endpoints.
 */
export async function POST(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const want = Buffer.from(expected)
  if (supplied.length !== want.length || !timingSafeEqual(supplied, want)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return NextResponse.json(await runBroadcastTick(supabaseAdmin()))
}
