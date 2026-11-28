import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { agentServiceErrorResponse } from '@/lib/ai/agent-route-helpers'
import { listAgentVersions } from '@/lib/ai/service'

type Params = { params: Promise<{ id: string }> }

/** GET /api/ai/agents/[id]/versions  (admin+): the agent's earlier setups, newest first. */
export async function GET(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const r = await listAgentVersions(supabase, accountId, (await params).id)
    if (!r.ok) return agentServiceErrorResponse(r, 'ai.agents.loadFailed')
    return NextResponse.json({ versions: r.data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
