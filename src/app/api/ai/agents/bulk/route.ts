import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { agentServiceErrorResponse } from '@/lib/ai/agent-route-helpers'
import { bulkAgents } from '@/lib/ai/service'

/**
 * POST /api/ai/agents/bulk  (admin+): change several agents at once.
 * Body: { ids: string[], action: 'on' | 'off' | 'delete' | 'update' | 'knowledge_add' | 'knowledge_remove',
 * patch?: { channels, reply_mode, ... }, source_ids?: string[] (for the two knowledge actions) }
 * Each agent is handled on its own; the response lists the ones done and the ones skipped (e.g. the default agent
 * can't be deleted).
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-agents:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const r = await bulkAgents(supabase, accountId, await request.json().catch(() => null))
    if (!r.ok) return agentServiceErrorResponse(r, 'ai.agents.saveFailed')
    return NextResponse.json(r.data)
  } catch (err) {
    return toErrorResponse(err)
  }
}
