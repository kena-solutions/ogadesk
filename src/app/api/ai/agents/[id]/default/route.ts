import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { agentServiceErrorResponse } from '@/lib/ai/agent-route-helpers'
import { setDefaultAgent } from '@/lib/ai/service'

type Params = { params: Promise<{ id: string }> }

/** POST /api/ai/agents/[id]/default  (admin+): make this agent the default. */
export async function POST(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-agents:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const r = await setDefaultAgent(supabase, accountId, (await params).id)
    if (!r.ok) return agentServiceErrorResponse(r, 'ai.agents.saveFailed')
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
