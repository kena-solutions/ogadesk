import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadEmbedder } from '@/lib/ai/embedder'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * GET /api/ai/knowledge/health  (admin+)
 * Whether the library is in good shape: how many documents are searched by keywords only (no embeddings), which
 * source of embeddings the workspace has (own key, OgaDesk AI, none), and sources that failed or fell behind.
 */
export async function GET() {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-kb-health:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const [health, embedder] = await Promise.all([
      supabase.rpc('ai_knowledge_health', { p_account: accountId }),
      loadEmbedder(supabase, accountId),
    ])
    if (health.error) {
      console.error('[ai/knowledge/health] failed:', health.error)
      return NextResponse.json({ error: t('ai.knowledge.healthFailed') }, { status: 500 })
    }
    return NextResponse.json({
      ...(health.data as Record<string, unknown>),
      embedder: embedder.corrupt && embedder.source === 'none' ? 'broken' : embedder.source,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
