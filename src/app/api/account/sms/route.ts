// ============================================================
// /api/account/sms - does this workspace use SMS?
//
//   GET   → { available, enabled, freeCredits }  (any member)  available = could be turned on here
//   PATCH { enabled } → turn SMS on or off         (owner); the first time on gives the free sign-up credits
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { smsAccess, smsOptedIn } from '@/lib/channels/sms/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const db = supabaseAdmin()
    const access = await smsAccess(db, ctx.accountId)
    // What turning it on would give, if it has not been given yet.
    const { data: free } = access.available ? await db.rpc('sms_signup_credits', { p_account: ctx.accountId }) : { data: 0 }
    const freeCredits = Number(free ?? 0)
    return NextResponse.json({ available: access.available, enabled: access.enabled, optedIn: await smsOptedIn(db, ctx.accountId), freeCredits })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    if (ctx.role !== 'owner') return NextResponse.json({ error: 'Only the workspace owner can do this' }, { status: 403 })
    const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null
    if (typeof body?.enabled !== 'boolean') return NextResponse.json({ error: "'enabled' is required" }, { status: 400 })
    const db = supabaseAdmin()
    const access = await smsAccess(db, ctx.accountId)
    if (!access.available) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
    // SMS has no switch any more; turning it "off" changes nothing. Turning it on only claims the free credits.
    if (!body.enabled) return NextResponse.json({ ok: true, enabled: true, granted: 0 })
    const { data, error } = await db.rpc('sms_opt_in', { p_account: ctx.accountId })
    if (error) return NextResponse.json({ error: 'failed' }, { status: 500 })
    return NextResponse.json({ ok: true, enabled: true, granted: Number(data ?? 0) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
