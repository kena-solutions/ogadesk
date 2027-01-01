// /api/ads/campaigns?range=all|30d - GET: every campaign of the connected ad accounts with its spend, leads and sales
// (the Ads tab). Any member.

import { NextResponse } from 'next/server'

import { getCurrentAccount } from '@/lib/auth/account'
import { integrationError } from '@/lib/integrations/http'
import { adsConnections, loadCampaignList } from '@/lib/ads/queries'

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    const range = new URL(request.url).searchParams.get('range') === '30d' ? '30d' : 'all'
    const [list, connections] = await Promise.all([loadCampaignList(ctx.supabase, ctx.accountId, range), adsConnections(ctx.accountId)])
    return NextResponse.json({ range, connections, ...list })
  } catch (err) {
    return integrationError(err, 'GET /api/ads/campaigns')
  }
}
