// POST /api/channels/email/events/process - the events queue consumer (x-cron-secret). Applies a batch.

import { NextResponse } from 'next/server'

import { applyEventMessages, type EventMessage } from '@/lib/channels/email/campaign-events'
import { platformPostShiba } from '@/lib/channels/email/postshiba'
import { cronAuthorized } from '@/lib/crm/secret'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function POST(request: Request) {
  const auth = cronAuthorized(request)
  if (auth === 'unconfigured') return NextResponse.json({ error: 'AUTOMATION_CRON_SECRET is not set' }, { status: 503 })
  if (auth === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const body = (await request.json().catch(() => null)) as { messages?: unknown } | null
  const messages = Array.isArray(body?.messages) ? (body.messages as EventMessage[]).filter((m) => m && typeof m === 'object') : []
  const db = supabaseAdmin()
  const changed = await applyEventMessages(db, messages, await platformPostShiba(db))
  return NextResponse.json({ changed })
}
