// POST /api/outbound/deliver - the queue consumer (x-cron-secret). Sends one waiting message.

import { NextResponse } from 'next/server'

import { isUuid } from '@/lib/api/v1/pagination'
import { cronAuthorized } from '@/lib/crm/secret'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { deliverOutbound } from '@/lib/outbound/deliver'

export async function POST(request: Request) {
  const auth = cronAuthorized(request)
  if (auth === 'unconfigured') return NextResponse.json({ error: 'AUTOMATION_CRON_SECRET is not set' }, { status: 503 })
  if (auth === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null
  const id = typeof body?.id === 'string' ? body.id : ''
  // A malformed job is finished, not retried.
  if (!isUuid(id)) return NextResponse.json({ state: 'done' })
  return NextResponse.json(await deliverOutbound(supabaseAdmin(), id))
}
