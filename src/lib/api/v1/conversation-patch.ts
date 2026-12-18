// The status / assignee change behind PATCH /conversations/{id} and PATCH /conversations/bulk.
import type { SupabaseClient } from '@supabase/supabase-js'
import { badRequest } from '@/lib/api/v1/respond'
import { isUuid } from '@/lib/api/v1/pagination'

const STATUSES = ['open', 'pending', 'closed'] as const

export async function conversationPatch(db: SupabaseClient, accountId: string, body: Record<string, unknown>) {
  const patch: Record<string, unknown> = {}
  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !(STATUSES as readonly string[]).includes(body.status)) {
      throw badRequest("'status' must be open, pending or closed")
    }
    patch.status = body.status
  }
  if (body.assigned_agent_id !== undefined) {
    const agent = body.assigned_agent_id
    if (agent !== null) {
      if (typeof agent !== 'string' || !isUuid(agent)) throw badRequest("'assigned_agent_id' must be a user id or null")
      // Only people who work in this account can be assigned (viewers can't handle chats).
      const { data: member } = await db
        .from('profiles')
        .select('user_id')
        .eq('user_id', agent)
        .eq('account_id', accountId)
        .in('account_role', ['owner', 'admin', 'agent'])
        .maybeSingle()
      if (!member) throw badRequest('That user is not a team member who can take conversations')
    }
    patch.assigned_agent_id = agent
  }
  if (Object.keys(patch).length === 0) throw badRequest("Send 'status' and/or 'assigned_agent_id'")
  return patch
}
