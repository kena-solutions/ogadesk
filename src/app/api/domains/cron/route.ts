// POST /api/domains/cron - cron (x-cron-secret). Moves waiting customer domains on (DNS proof, certificate), so they
// go live without anyone pressing anything, and clears deleted workspaces out of Cloudflare.

import { NextResponse } from 'next/server'

import { cronAuthorized } from '@/lib/crm/secret'
import { domainDeps } from '@/lib/domains/http'
import { sweepDomains } from '@/lib/domains/service'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function POST(request: Request) {
  const auth = cronAuthorized(request)
  if (auth === 'unconfigured') return NextResponse.json({ error: 'AUTOMATION_CRON_SECRET is not set' }, { status: 503 })
  if (auth === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const db = supabaseAdmin()
  const deps = await domainDeps(db)
  if (!deps.config.enabled) return NextResponse.json({ checked: 0, removed: 0 })
  return NextResponse.json(await sweepDomains(db, deps))
}
