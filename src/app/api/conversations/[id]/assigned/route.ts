import { after, NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { dispatchConversationAssigned } from '@/lib/automations/assigned'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/**
 * POST (agent+): the inbox calls this after assigning a chat in the browser, so "conversation assigned"
 * automations run. Who it is assigned to is read from the database, never from the request.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`assigned:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const { data } = await supabase.from('conversations').select('assigned_agent_id').eq('id', id).eq('account_id', accountId).maybeSingle()
    const agentId = (data as { assigned_agent_id: string | null } | null)?.assigned_agent_id
    if (agentId) after(() => dispatchConversationAssigned(supabaseAdmin(), accountId, id, agentId))
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
