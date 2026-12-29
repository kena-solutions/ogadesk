// GET /api/partner/payout/options?country=NG: what the payout form shows for a country. Without ?country,
// the caller's saved country, else where they are.
import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { detectCountry } from '@/lib/payments/customer'
import { payoutBanks, payoutRoute } from '@/lib/payouts/route'
import type { Bank } from '@/lib/payouts/provider'

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    const db = supabaseAdmin()
    const asked = new URL(request.url).searchParams.get('country')?.toUpperCase() ?? ''
    const country = /^[A-Z]{2}$/.test(asked) ? asked : await detectCountry(db, ctx.userId)
    const route = await payoutRoute(db, country)
    let banks: Bank[] | null = null
    if (route) {
      try {
        banks = await payoutBanks(route)
      } catch (e) {
        console.error('[payouts] bank list failed:', e instanceof Error ? e.message : e)
        return NextResponse.json({ error: 'payout:unavailable' }, { status: 503 })
      }
    }
    return NextResponse.json({ country, banks, verify: route?.support.verify ?? false })
  } catch (err) {
    return toErrorResponse(err)
  }
}
