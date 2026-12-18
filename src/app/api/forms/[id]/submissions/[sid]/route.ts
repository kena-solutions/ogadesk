import { after, NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { formErrorResponse } from '@/lib/forms/route-helpers'
import { FormError } from '@/lib/forms/server'
import { applySubmissionAction, loadSubmission } from '@/lib/forms/submission-actions'

/** spam | retry | release | accept. Agents and above. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; sid: string }> }) {
  try {
    const ctx = await requireRole('agent')
    const { id, sid } = await params
    const body = (await request.json().catch(() => null)) as { action?: string; blockNumber?: boolean; tagIds?: string[] } | null
    const { form, sub } = await loadSubmission(ctx.supabase, ctx.accountId, id, sid)
    const run = await applySubmissionAction({
      db: ctx.supabase,
      admin: supabaseAdmin(),
      accountId: ctx.accountId,
      userId: ctx.userId,
      form,
      sub,
      action: body?.action,
      blockNumber: body?.blockNumber,
      tagIds: Array.isArray(body?.tagIds) ? body.tagIds.filter((x): x is string => typeof x === 'string') : undefined,
    })
    if (run) after(run)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return formErrorResponse(err)
  }
}

/** Delete one submission. Admins and above. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; sid: string }> }) {
  try {
    const ctx = await requireRole('admin')
    const { id, sid } = await params
    await loadSubmission(ctx.supabase, ctx.accountId, id, sid)
    const { error } = await ctx.supabase.from('form_submissions').delete().eq('id', sid).eq('account_id', ctx.accountId)
    if (error) throw new FormError(error.message, 500)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return formErrorResponse(err)
  }
}
