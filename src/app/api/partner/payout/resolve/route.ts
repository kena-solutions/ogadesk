// POST /api/partner/payout/resolve { country, bankCode, accountNumber } → { accountName }: the name on an
// account, shown before saving. Saving looks it up again.
import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { PAYOUT_LOOKUP_LIMIT } from '@/lib/payouts/limits'
import { PayoutError } from '@/lib/payouts/provider'
import { payoutRoute } from '@/lib/payouts/route'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as { country?: unknown; bankCode?: unknown; accountNumber?: unknown } | null
    const country = typeof body?.country === 'string' ? body.country.toUpperCase() : ''
    const bankCode = typeof body?.bankCode === 'string' ? body.bankCode.slice(0, 40) : ''
    const accountNumber = typeof body?.accountNumber === 'string' ? body.accountNumber.replace(/\s+/g, '') : ''
    if (!bankCode || !/^[A-Za-z0-9-]{6,34}$/.test(accountNumber)) return NextResponse.json({ error: 'payout:number' }, { status: 400 })

    const limit = checkRateLimit(`payout-resolve:${ctx.userId}`, PAYOUT_LOOKUP_LIMIT)
    if (!limit.success) return rateLimitResponse(limit)

    const route = await payoutRoute(supabaseAdmin(), country)
    if (!route?.support.verify) return NextResponse.json({ error: 'payout:unavailable' }, { status: 409 })
    try {
      return NextResponse.json(await route.provider.resolveAccount(route.ctx, { bankCode, accountNumber }))
    } catch (e) {
      if (!(e instanceof PayoutError)) throw e
      console.error('[payouts] resolve failed:', e.message)
      const bad = e.outcome === 'rejected' && e.status !== 401
      return NextResponse.json({ error: bad ? 'payout:account' : 'payout:unavailable' }, { status: bad ? 400 : 503 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
