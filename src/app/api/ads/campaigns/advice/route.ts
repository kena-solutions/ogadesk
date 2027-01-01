// /api/ads/campaigns/advice - POST (admins): { ids: [campaign row ids], range?, locale? } → { text }
// AI advice on those campaigns. It spends the workspace's AI credits.

import { NextResponse } from 'next/server'
import { z } from 'zod'

import { defaultLocale, LOCALES } from '@/i18n/locales'
import { AiError } from '@/lib/ai/types'
import { requireRole } from '@/lib/auth/account'
import { integrationError, readJson } from '@/lib/integrations/http'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { adviseAds, MAX_ADVISED } from '@/lib/ads/advice'
import { loadCampaignList } from '@/lib/ads/queries'

const schema = z.object({ ids: z.array(z.uuid()).min(1).max(MAX_ADVISED), range: z.enum(['all', '30d']).default('all'), locale: z.enum(LOCALES).optional() })

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const user = checkRateLimit(`ai-ads:${ctx.userId}`, RATE_LIMITS.aiAdAdvice)
    if (!user.success) return rateLimitResponse(user)
    const team = checkRateLimit(`ai-ads-acct:${ctx.accountId}`, RATE_LIMITS.aiAdAdviceAccount)
    if (!team.success) return rateLimitResponse(team)

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return NextResponse.json({ error: `Choose up to ${MAX_ADVISED} campaigns.` }, { status: 400 })
    const { ids, range, locale } = parsed.data
    const wanted = new Set(ids)
    const campaigns = (await loadCampaignList(ctx.supabase, ctx.accountId, range)).campaigns.filter((c) => wanted.has(c.id))
    if (!campaigns.length) return NextResponse.json({ error: 'Those campaigns are no longer listed.' }, { status: 404 })
    return NextResponse.json({ text: await adviseAds(ctx.supabase, ctx.accountId, campaigns, { range, locale: locale ?? defaultLocale() }) })
  } catch (err) {
    // Out of credits, AI paused, provider down: the message is already written for the person.
    if (err instanceof AiError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status >= 400 && err.status < 600 ? err.status : 502 })
    return integrationError(err, 'POST /api/ads/campaigns/advice')
  }
}
