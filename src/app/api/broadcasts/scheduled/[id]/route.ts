import { after, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { scheduleErrorResponse } from '@/lib/broadcasts/http'
import { deleteScheduled, sendScheduledNow, updateScheduled } from '@/lib/broadcasts/manage'
import { runOne } from '@/lib/broadcasts/scheduler'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Context = { params: Promise<{ id: string }> }

/** PATCH: `{ action: 'send_now' }`, or the whole broadcast again to change it. Only before it has gone out. */
export async function PATCH(request: Request, { params }: Context) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await params
    const body = await request.json().catch(() => null)
    const db = supabaseAdmin()
    if (body?.action === 'send_now') {
      await sendScheduledNow(db, accountId, id)
      after(() => runOne(db, id))
    } else {
      await updateScheduled(db, accountId, id, body ?? {})
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return scheduleErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const { accountId } = await requireRole('agent')
    await deleteScheduled(supabaseAdmin(), accountId, (await params).id)
    return NextResponse.json({ success: true })
  } catch (err) {
    return scheduleErrorResponse(err)
  }
}
