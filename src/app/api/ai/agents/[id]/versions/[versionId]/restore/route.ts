import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { agentServiceErrorResponse } from '@/lib/ai/agent-route-helpers'
import { restoreAgentVersion } from '@/lib/ai/service'

type Params = { params: Promise<{ id: string; versionId: string }> }

/** POST /api/ai/agents/[id]/versions/[versionId]/restore  (admin+): put an earlier setup back (undoable: the current one is saved first). */
export async function POST(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-agents:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const { id, versionId } = await params
    const r = await restoreAgentVersion(supabase, accountId, id, versionId, userId)
    if (!r.ok) return agentServiceErrorResponse(r, 'ai.agents.saveFailed')
    return NextResponse.json({ agent: r.data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
