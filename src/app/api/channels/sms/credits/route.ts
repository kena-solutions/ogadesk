// ============================================================
// /api/channels/sms/credits - the SMS credit balance, and buying more.
//
//   GET  → balance, free credits and the price of each pack   (any member)
//   POST { credits, method, returnTo? } → start a checkout                (admin+)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { CREDIT_METHODS, SMS_CREDIT_PACKS, creditOptions } from '@/lib/channels/email/credits'
import { smsAccess } from '@/lib/channels/sms/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { startCheckout } from '@/lib/payments/checkout'
import { customerPaymentContext } from '@/lib/payments/customer'
import { safeReturnPath } from '@/lib/payments/return-to'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { SITE_URL } from '@/lib/seo'

export async function GET(request: Request) {
  try {
    const { accountId, userId } = await requireRole('viewer')
    const db = supabaseAdmin()
    if (!(await smsAccess(db, accountId)).enabled) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
    // The pack prices take a while to work out, so they come only when asked for (the "Buy credits" dialog).
    if (new URL(request.url).searchParams.get('packs') === '1') {
      const pc = await customerPaymentContext(db, accountId, userId)
      return NextResponse.json({ packs: await creditOptions(db, pc, 'sms') })
    }
    const [{ data: credits }, { data: claimable }] = await Promise.all([
      db.from('sms_credits').select('balance, free').eq('account_id', accountId).maybeSingle(),
      db.rpc('sms_signup_credits', { p_account: accountId }),
    ])
    const c = credits as { balance?: number; free?: number } | null
    return NextResponse.json({ balance: c?.balance ?? 0, free: c?.free ?? 0, claimable: Number(claimable ?? 0) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const limit = checkRateLimit(`billing:checkout:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    if (!(await smsAccess(supabaseAdmin(), ctx.accountId)).enabled) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
    const body = (await request.json().catch(() => null)) as { credits?: unknown; method?: unknown; returnTo?: unknown } | null
    const credits = SMS_CREDIT_PACKS.find((c) => c === body?.credits)
    const method = CREDIT_METHODS.find((m) => m === body?.method)
    if (!credits || !method) return NextResponse.json({ error: "'credits' and 'method' are required" }, { status: 400 })
    const db = supabaseAdmin()
    const pc = await customerPaymentContext(db, ctx.accountId, ctx.userId)
    if (pc.mode === 'off') return NextResponse.json({ error: 'payments_off' }, { status: 409 })
    const { data: profile } = await db.from('profiles').select('email').eq('user_id', ctx.userId).maybeSingle()
    const email = typeof profile?.email === 'string' ? profile.email : ''
    if (!email) return NextResponse.json({ error: 'Your profile has no email address' }, { status: 400 })

    const r = await startCheckout(db, {
      accountId: ctx.accountId, userId: ctx.userId, email, planId: '', interval: 'monthly', smsCredits: credits, method,
      country: pc.country, currency: pc.currency, mode: pc.mode, appUrl: SITE_URL, transferExpiryDays: pc.transferExpiryDays,
      returnTo: safeReturnPath(body?.returnTo) ?? undefined,
    })
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.error === 'no_provider' ? 409 : 502 })
    return NextResponse.json({
      reference: r.reference,
      ...(r.result.kind === 'redirect' ? { redirectUrl: r.result.url } : r.result.kind === 'instructions' ? { instructions: r.result.instructions } : { completed: true }),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
