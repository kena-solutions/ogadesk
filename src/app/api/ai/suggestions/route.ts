import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * GET /api/ai/suggestions  (admin+)
 * Answers drafted from chats a teammate took over, waiting for a decision (newest first).
 */
export async function GET() {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-suggestions:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { data, error } = await supabase
      .from('ai_knowledge_suggestions')
      .select('id, question, suggested_answer, agent_id, conversation_id, created_at')
      .eq('account_id', accountId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(20)
    if (error) {
      console.error('[ai/suggestions] list failed:', error)
      return NextResponse.json({ error: t('ai.suggestionsFailed') }, { status: 500 })
    }
    return NextResponse.json({ suggestions: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}
