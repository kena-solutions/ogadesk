import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * PATCH /api/ai/suggestions/:id  { status: 'accepted' | 'dismissed' }  (admin+)
 * Accepting is recorded after the Q&A source was created (the dialog does that, so the admin can edit first).
 * Only a pending suggestion can be decided, once.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-suggestions-set:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const body = (await request.json().catch(() => null)) as { status?: unknown } | null
    if (body?.status !== 'accepted' && body?.status !== 'dismissed') {
      return NextResponse.json({ error: t('ai.suggestionInvalid') }, { status: 400 })
    }
    const { data, error } = await supabase
      .from('ai_knowledge_suggestions')
      .update({ status: body.status, decided_at: new Date().toISOString(), decided_by: userId })
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('status', 'pending')
      .select('id')
    if (error) {
      console.error('[ai/suggestions] update failed:', error)
      return NextResponse.json({ error: t('ai.suggestionsFailed') }, { status: 500 })
    }
    if (!data || data.length === 0) return NextResponse.json({ error: t('ai.suggestionGone') }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
