// /api/integrations/activity - GET: the latest AI tool calls (arguments are stored redacted). ?status=pending_approval
// filters. Members can read (the inbox approval banner uses the same data).

import { NextResponse } from 'next/server'

import { getCurrentAccount } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { redact } from '@/lib/ai/tools/registry'
import { integrationError } from '@/lib/integrations/http'

const STATUSES = new Set(['ok', 'error', 'pending_approval', 'approved', 'rejected', 'expired', 'proposed'])

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    const url = new URL(request.url)
    const status = url.searchParams.get('status')
    const conversation = url.searchParams.get('conversation_id')
    let q = ctx.supabase
      .from('ai_tool_calls')
      .select('id, conversation_id, agent_id, integration_id, tool_name, mode, kind, arguments, summary, result, status, error, duration_ms, decided_by, decided_at, expires_at, created_at')
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false })
      .limit(100)
    if (status && STATUSES.has(status)) q = q.eq('status', status)
    if (conversation) q = q.eq('conversation_id', conversation)
    const { data, error } = await q
    if (error) {
      console.error('[GET /api/integrations/activity]', error)
      return NextResponse.json({ error: 'Could not load activity' }, { status: 500 })
    }
    // Who ran each one: the AI agent's name, or the teammate who pressed the button.
    const rows = data ?? []
    const agentIds = [...new Set(rows.map((c) => c.agent_id as string | null).filter((x): x is string => !!x))]
    const userIds = [...new Set(rows.filter((c) => c.mode === 'manual').map((c) => c.decided_by as string | null).filter((x): x is string => !!x))]
    const db = supabaseAdmin()
    const [agents, members] = await Promise.all([
      agentIds.length ? db.from('ai_agents').select('id, name').eq('account_id', ctx.accountId).in('id', agentIds) : { data: [] },
      userIds.length ? db.from('workspace_members').select('user_id, full_name').eq('account_id', ctx.accountId).in('user_id', userIds) : { data: [] },
    ])
    const agentName = new Map(((agents.data ?? []) as { id: string; name: string }[]).map((a) => [a.id, a.name]))
    const memberName = new Map(((members.data ?? []) as { user_id: string; full_name: string | null }[]).map((m) => [m.user_id, m.full_name]))
    return NextResponse.json({
      calls: rows.map((c) => ({
        ...c,
        arguments: redact(c.arguments),
        by: c.mode === 'manual' ? (memberName.get(c.decided_by as string) ?? null) : (agentName.get(c.agent_id as string) ?? null),
      })),
    })
  } catch (err) {
    return integrationError(err, 'GET /api/integrations/activity')
  }
}
