// POST /api/account/email-domain/smtp/reveal { password } | { code }
//
// Shows the SMTP password again to an admin who confirms it is them (password, or the emailed code for
// people who signed in with Google). { password: null } for a login made before passwords were kept.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkConfirm } from '@/lib/auth/confirm'
import { revealSmtpPassword } from '@/lib/channels/email/smtp'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    // Guessing: a tight budget per person.
    const limit = checkRateLimit(`admin:smtpReveal:${ctx.userId}`, { limit: 5, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as { password?: unknown; code?: unknown } | null
    const { data } = await ctx.supabase.auth.getUser()
    const user = data.user
    if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE })
    if (!(await checkConfirm(supabaseAdmin(), user, body ?? {}))) return NextResponse.json({ error: 'wrong' }, { status: 401, headers: NO_STORE })
    return NextResponse.json({ password: await revealSmtpPassword(supabaseAdmin(), ctx.accountId) }, { headers: NO_STORE })
  } catch (err) {
    return toErrorResponse(err)
  }
}
