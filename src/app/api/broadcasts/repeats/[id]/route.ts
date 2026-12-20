import { after, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { scheduleErrorResponse } from '@/lib/broadcasts/http'
import { actOnRepeat, deleteRepeat, updateRepeat, type RepeatAction } from '@/lib/broadcasts/manage'
import { runOne } from '@/lib/broadcasts/scheduler'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Context = { params: Promise<{ id: string }> }
const ACTIONS: readonly RepeatAction[] = ['pause', 'resume', 'skip', 'send_now']

/** PATCH: `{ action }` (pause, resume, skip, send_now), or the whole broadcast again to change it. */
export async function PATCH(request: Request, { params }: Context) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await params
    const body = await request.json().catch(() => null)
    const db = supabaseAdmin()
    if (ACTIONS.includes(body?.action)) {
      const broadcastId = await actOnRepeat(db, accountId, id, body.action)
      if (broadcastId) after(() => runOne(db, broadcastId))
    } else {
      await updateRepeat(db, accountId, id, body ?? {})
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return scheduleErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const { accountId } = await requireRole('agent')
    await deleteRepeat(supabaseAdmin(), accountId, (await params).id)
    return NextResponse.json({ success: true })
  } catch (err) {
    return scheduleErrorResponse(err)
  }
}
