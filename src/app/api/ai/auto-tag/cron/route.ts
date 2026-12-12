import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { runAutoTagBatch } from '@/lib/ai/auto-tag'

/**
 * POST /api/ai/auto-tag/cron: suggest (or add) tags for chats where the customer wrote and then went quiet. Run by the
 * Worker's 5-minute cron; needs the shared secret in `x-cron-secret` (AUTOMATION_CRON_SECRET), like the other cron endpoints.
 */
export async function POST(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const want = Buffer.from(expected)
  if (supplied.length !== want.length || !timingSafeEqual(supplied, want)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await runAutoTagBatch(supabaseAdmin())
  return NextResponse.json(result)
}
