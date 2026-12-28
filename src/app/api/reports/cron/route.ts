import { NextResponse } from 'next/server'

import { cronAuthorized } from '@/lib/crm/secret'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { runPerformanceReports } from '@/lib/reports/run'

export const maxDuration = 60

/** POST /api/reports/cron: send the weekly and monthly performance emails that are due. Header: `x-cron-secret`. */
export async function POST(request: Request) {
  const auth = cronAuthorized(request)
  if (auth === 'unconfigured') return NextResponse.json({ error: 'AUTOMATION_CRON_SECRET is not set' }, { status: 503 })
  if (auth === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return NextResponse.json(await runPerformanceReports(supabaseAdmin()))
}
