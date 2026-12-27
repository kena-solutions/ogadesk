// ============================================================
// /api/account/email-domain/credits - what has been sent, and buying extra emails.
//
//   GET  → usage, balance and the price of each pack   (any member)
//   POST { credits, method } → start a checkout       (admin+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { getEntitlements } from '@/lib/billing/entitlements'
import { CREDIT_METHODS, CREDIT_PACKS, creditOptions, emailUsage } from '@/lib/channels/email/credits'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { startCheckout } from '@/lib/payments/checkout'
import { safeReturnPath } from '@/lib/payments/return-to'
import { customerPaymentContext } from '@/lib/payments/customer'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { SITE_URL } from '@/lib/seo'

export async function GET() {
  try {
    const { accountId, userId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const [ents, usage, pc] = await Promise.all([getEntitlements(db, accountId), emailUsage(db, accountId), customerPaymentContext(db, accountId, userId)])
    const limit = (k: string) => (typeof ents.limits[k as 'emails_per_day'] === 'number' ? (ents.limits[k as 'emails_per_day'] as number) : null)
    return NextResponse.json({
      ...usage,
      daily: limit('emails_per_day'),
      monthly: limit('emails_per_month'),
      packs: await creditOptions(db, pc),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const limit = checkRateLimit(`billing:checkout:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as { credits?: unknown; method?: unknown; returnTo?: unknown } | null
    const credits = CREDIT_PACKS.find((c) => c === body?.credits)
    const method = CREDIT_METHODS.find((m) => m === body?.method)
    if (!credits || !method) return NextResponse.json({ error: "'credits' and 'method' are required" }, { status: 400 })
    const db = supabaseAdmin()
    const pc = await customerPaymentContext(db, ctx.accountId, ctx.userId)
    if (pc.mode === 'off') return NextResponse.json({ error: 'payments_off' }, { status: 409 })
    const { data: profile } = await db.from('profiles').select('email').eq('user_id', ctx.userId).maybeSingle()
    const email = typeof profile?.email === 'string' ? profile.email : ''
    if (!email) return NextResponse.json({ error: 'Your profile has no email address' }, { status: 400 })

    const r = await startCheckout(db, {
      accountId: ctx.accountId, userId: ctx.userId, email, planId: '', interval: 'monthly', emailCredits: credits, method,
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
