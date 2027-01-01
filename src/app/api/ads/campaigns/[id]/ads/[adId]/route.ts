// /api/ads/campaigns/[id]/ads/[adId] - GET: one ad (words, picture, numbers by day) and the people who came from it.
// Any member.

import { NextResponse } from 'next/server'

import { getCurrentAccount } from '@/lib/auth/account'
import { integrationError } from '@/lib/integrations/http'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { adsConnections, AdsNotFound, loadAdDetail } from '@/lib/ads/queries'
import { AdsApiError } from '@/lib/ads/types'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Ad ids are numbers. Anything else never reaches the ad network's address. */
const AD_ID = /^\d{1,32}$/

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; adId: string }> }) {
  try {
    const ctx = await getCurrentAccount()
    const rl = checkRateLimit(`ads:live:${ctx.userId}`, RATE_LIMITS.adsLive)
    if (!rl.success) return rateLimitResponse(rl)
    const { id, adId } = await params
    if (!UUID.test(id) || !AD_ID.test(adId)) return NextResponse.json({ error: 'Ad not found' }, { status: 404 })
    const [detail, connections] = await Promise.all([loadAdDetail(ctx.supabase, ctx.accountId, id, adId), adsConnections(ctx.accountId)])
    return NextResponse.json({ ...detail, connections })
  } catch (err) {
    if (err instanceof AdsNotFound) return NextResponse.json({ error: 'Ad not found' }, { status: 404 })
    // The network's own words (expired sign-in, removed ad) are the useful answer.
    if (err instanceof AdsApiError) return NextResponse.json({ error: err.message }, { status: 422 })
    return integrationError(err, 'GET /api/ads/campaigns/:id/ads/:adId')
  }
}
