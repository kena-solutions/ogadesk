import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { syncDueAds } from '@/lib/ads/run-sync'

/**
 * POST /api/ads/cron: pull ad spend for every connected Meta Ads / TikTok Ads integration whose last sync is over an hour
 * old. Run by the Worker's 5-minute cron; needs the shared secret in `x-cron-secret` (AUTOMATION_CRON_SECRET).
 */
export async function POST(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const want = Buffer.from(expected)
  if (supplied.length !== want.length || !timingSafeEqual(supplied, want)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return NextResponse.json(await syncDueAds(supabaseAdmin()))
}
