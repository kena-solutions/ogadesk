// ============================================================
// /api/account/branding - the "Powered by OgaDesk" switch.
//
//   GET              → { hidden, canRemove }   (any member)
//   PATCH { hidden } → save it                 (admin+; hiding needs the remove_branding plan feature)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { assertFeature } from '@/lib/billing/entitlements'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const [{ data }, canRemove] = await Promise.all([
      supabase.from('accounts').select('hide_branding').eq('id', accountId).maybeSingle(),
      assertFeature(supabase, accountId, 'remove_branding').then(() => true, () => false),
    ])
    return NextResponse.json({ hidden: canRemove && (data as { hide_branding?: boolean } | null)?.hide_branding === true, canRemove })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`branding:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const hidden = ((await request.json().catch(() => null)) as { hidden?: unknown } | null)?.hidden
    if (typeof hidden !== 'boolean') return NextResponse.json({ error: 'invalid' }, { status: 400 })
    if (hidden) await assertFeature(supabase, accountId, 'remove_branding')
    const { error } = await supabase.from('accounts').update({ hide_branding: hidden }).eq('id', accountId)
    if (error) throw new Error(error.message)
    return NextResponse.json({ hidden })
  } catch (err) {
    return toErrorResponse(err)
  }
}
