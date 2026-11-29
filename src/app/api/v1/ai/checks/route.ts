// GET /api/v1/ai/checks (ai:read) - the saved questions ("checks") an AI agent is re-tested against, with how each one
// came out last time. Optional ?agent_id= limits it to one agent. Running them is done in the app (it spends AI credits).
import { requireApiKey } from '@/lib/auth/api-context'
import { fail, ok, toApiErrorResponse } from '@/lib/api/v1/respond'

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'ai:read')
    const agentId = new URL(request.url).searchParams.get('agent_id')
    let q = ctx.supabase
      .from('ai_eval_cases')
      .select('id, agent_id, question, origin, last_result, last_run_at, created_at')
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: true })
      .limit(200)
    if (agentId) q = q.eq('agent_id', agentId)
    const { data, error } = await q
    if (error) return fail('internal', 'Failed to list checks', 500)
    const rows = (data ?? []) as Array<{ last_result: { status?: string } | null }>
    const counts: Record<string, number> = {}
    for (const r of rows) { const s = r.last_result?.status ?? 'not_run'; counts[s] = (counts[s] ?? 0) + 1 }
    return ok({ checks: data ?? [], summary: counts })
  } catch (err) {
    return toApiErrorResponse(err)
  }
}
