import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cronAuthorized } from '@/lib/crm/secret'
import { flushConversions } from '@/lib/conversions/flush'

export const maxDuration = 60

/** POST /api/conversions/flush: send queued Meta / TikTok conversion events. Run by the Worker's 5-minute cron (x-cron-secret). */
export async function POST(request: Request) {
  const auth = cronAuthorized(request)
  if (auth === 'unconfigured') return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  if (auth !== 'ok') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await flushConversions(supabaseAdmin()))
}
