// /api/ads/campaigns/status - POST (admins): pause or turn on campaigns at their network, or one ad.
//   { on: boolean, ids: [campaign row ids] }
//   { on: boolean, ids: [one campaign row id], adId }

import { NextResponse } from 'next/server'
import { z } from 'zod'

import { requireRole } from '@/lib/auth/account'
import { integrationError, readJson } from '@/lib/integrations/http'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { switchCampaigns } from '@/lib/ads/switch-campaigns'

const schema = z
  .object({ on: z.boolean(), ids: z.array(z.uuid()).min(1).max(50), adId: z.string().regex(/^\d{1,32}$/).optional() })
  .refine((v) => !v.adId || v.ids.length === 1, 'An ad belongs to one campaign.')

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const rl = checkRateLimit(`admin:adsSwitch:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return NextResponse.json({ error: 'Send on and the campaigns to switch.' }, { status: 400 })
    const { on, ids, adId } = parsed.data
    return NextResponse.json({ results: await switchCampaigns(ctx.supabase, ctx, [...new Set(ids)], on, adId) })
  } catch (err) {
    return integrationError(err, 'POST /api/ads/campaigns/status')
  }
}
