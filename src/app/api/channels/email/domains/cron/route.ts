// POST /api/channels/email/domains/cron - cron (x-cron-secret). Checks domains still waiting on DNS, so they
// connect (and the owner is told) without anyone pressing anything.

import { NextResponse } from 'next/server'

import { checkPendingDomains } from '@/lib/channels/email/domains'
import { platformPostShiba } from '@/lib/channels/email/postshiba'
import { cronAuthorized } from '@/lib/crm/secret'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function POST(request: Request) {
  const auth = cronAuthorized(request)
  if (auth === 'unconfigured') return NextResponse.json({ error: 'AUTOMATION_CRON_SECRET is not set' }, { status: 503 })
  if (auth === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const db = supabaseAdmin()
  const client = await platformPostShiba(db)
  if (!client) return NextResponse.json({ checked: 0 })
  return NextResponse.json({ checked: await checkPendingDomains(db, client) })
}
