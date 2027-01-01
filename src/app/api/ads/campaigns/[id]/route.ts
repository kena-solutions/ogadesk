// /api/ads/campaigns/[id] - GET: one campaign and its ads, asked from the ad network as the page opens. Any member.

import { NextResponse } from 'next/server'

import { getCurrentAccount } from '@/lib/auth/account'
import { integrationError } from '@/lib/integrations/http'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { adsConnections, AdsNotFound, loadCampaignDetail } from '@/lib/ads/queries'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getCurrentAccount()
    const rl = checkRateLimit(`ads:live:${ctx.userId}`, RATE_LIMITS.adsLive)
    if (!rl.success) return rateLimitResponse(rl)
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
    const [detail, connections] = await Promise.all([loadCampaignDetail(ctx.supabase, ctx.accountId, id), adsConnections(ctx.accountId)])
    return NextResponse.json({ ...detail, connections })
  } catch (err) {
    if (err instanceof AdsNotFound) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
    return integrationError(err, 'GET /api/ads/campaigns/:id')
  }
}
