// POST /api/outbound/cron - cron (x-cron-secret), safety net: puts due messages back on the send queue.

import { NextResponse } from 'next/server'

import { cronAuthorized } from '@/lib/crm/secret'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { sweepOutbound } from '@/lib/outbound/deliver'

export async function POST(request: Request) {
  const auth = cronAuthorized(request)
  if (auth === 'unconfigured') return NextResponse.json({ error: 'AUTOMATION_CRON_SECRET is not set' }, { status: 503 })
  if (auth === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return NextResponse.json(await sweepOutbound(supabaseAdmin()))
}
