import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'
import { parseMinutesPerChat } from '@/lib/ai/results'

const t = getT('Api')

/**
 * GET /api/ai/results?days=30  (admin+)
 * What the AI agents achieved: chats resolved without a teammate, handed off, still open, nudges, actions, ratings
 * and cost (see migration 153 for what "resolved" means).
 *
 * PATCH /api/ai/results  { minutes_per_chat }  (admin+)
 * The one assumption behind "hours saved": how long a teammate would spend on a chat like these.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-results:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const param = new URL(request.url).searchParams.get('days')
    const raw = param === null || param.trim() === '' ? NaN : Number(param)
    const days = Number.isFinite(raw) ? Math.min(90, Math.max(1, Math.floor(raw))) : 30

    const { data, error } = await supabase.rpc('ai_agent_results', { p_account: accountId, p_days: days })
    if (error) {
      console.error('[ai/results] failed:', error)
      return NextResponse.json({ error: t('ai.resultsFailed') }, { status: 500 })
    }
    return NextResponse.json({ days, ...(data as Record<string, unknown>) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-results-set:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as { minutes_per_chat?: unknown } | null
    const minutes = parseMinutesPerChat(body?.minutes_per_chat)
    if (minutes === null) return NextResponse.json({ error: t('ai.minutesInvalid') }, { status: 400 })

    const { error } = await supabase.from('accounts').update({ ai_minutes_per_chat: minutes }).eq('id', accountId)
    if (error) {
      console.error('[ai/results] save failed:', error)
      return NextResponse.json({ error: t('ai.resultsFailed') }, { status: 500 })
    }
    return NextResponse.json({ minutes_per_chat: minutes })
  } catch (err) {
    return toErrorResponse(err)
  }
}
