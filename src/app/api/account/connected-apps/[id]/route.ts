// DELETE /api/account/connected-apps/<id>: disconnect an AI app. Its tokens stop working immediately.
import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { canManageMembers } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { revokeGrant } from '@/lib/oauth/tokens'

export const dynamic = 'force-dynamic'

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getCurrentAccount()
    const { id } = await params
    const db = supabaseAdmin()
    const { data } = await db.from('oauth_grants').select('id, user_id').eq('id', id).eq('account_id', ctx.accountId).is('revoked_at', null).maybeSingle()
    const grant = data as { id: string; user_id: string } | null
    if (!grant) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
    if (grant.user_id !== ctx.userId && !canManageMembers(ctx.role)) return NextResponse.json({ error: 'Only an admin can disconnect someone else’s app.' }, { status: 403 })
    await revokeGrant(db, grant.id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
