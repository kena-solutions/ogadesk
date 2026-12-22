// ============================================================
// /api/account/confirm - "confirm it's you" before a secret is shown.
//
//   GET  → { method: 'password' | 'code', email? }  how this person confirms (email is masked, code only)
//   POST → emails the 6-digit code (people without a password only)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { confirmMethodOf, maskEmail, sendConfirmCode } from '@/lib/auth/confirm'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

const NO_STORE = { 'Cache-Control': 'no-store' }

async function who() {
  const ctx = await requireRole('admin')
  const { data } = await ctx.supabase.auth.getUser()
  return { ctx, user: data.user }
}

export async function GET() {
  try {
    const { user } = await who()
    if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE })
    const method = confirmMethodOf(user)
    return NextResponse.json({ method, ...(method === 'code' && user.email ? { email: maskEmail(user.email) } : {}) }, { headers: NO_STORE })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST() {
  try {
    const { ctx, user } = await who()
    if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE })
    if (confirmMethodOf(user) !== 'code') return NextResponse.json({ error: 'not_needed' }, { status: 400, headers: NO_STORE })
    const limit = checkRateLimit(`admin:confirmCode:${ctx.userId}`, { limit: 5, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const result = await sendConfirmCode(supabaseAdmin(), user)
    if (result === 'wait') return NextResponse.json({ error: 'wait' }, { status: 429, headers: NO_STORE })
    if (result === 'no_email') return NextResponse.json({ error: 'no_email' }, { status: 503, headers: NO_STORE })
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    return toErrorResponse(err)
  }
}
