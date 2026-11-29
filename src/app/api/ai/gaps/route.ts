import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'
import { gapKey } from '@/lib/ai/gaps'

const t = getT('Api')

/**
 * POST /api/ai/gaps  { question, state: 'answered' | 'dismissed' }  (admin+)
 * A question the knowledge could not answer was dealt with: it leaves the gaps list until customers ask it again.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-gaps:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as { question?: unknown; state?: unknown } | null
    const key = typeof body?.question === 'string' ? gapKey(body.question) : null
    if (!key || (body?.state !== 'answered' && body?.state !== 'dismissed')) {
      return NextResponse.json({ error: t('ai.gapInvalid') }, { status: 400 })
    }
    const { error } = await supabase
      .from('ai_gap_state')
      .upsert({ account_id: accountId, question_key: key, state: body.state, created_at: new Date().toISOString() }, { onConflict: 'account_id,question_key' })
    if (error) {
      console.error('[ai/gaps] save failed:', error)
      return NextResponse.json({ error: t('ai.gapFailed') }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
