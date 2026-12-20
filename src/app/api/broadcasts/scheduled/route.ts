import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { scheduleErrorResponse } from '@/lib/broadcasts/http'
import { createScheduled } from '@/lib/broadcasts/manage'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** POST: schedule a broadcast for later, or set one to repeat (body.when.mode). */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = await request.json().catch(() => null)
    const created = await createScheduled(supabaseAdmin(), accountId, userId, body ?? {})
    return NextResponse.json(created, { status: 201 })
  } catch (err) {
    return scheduleErrorResponse(err)
  }
}
