import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * GET /api/ai/insights?days=30  (admin+)
 *
 * How the AI agents are doing: per agent, how many replies, handoffs and
 * skipped (something else had already replied); the questions the AI handed
 * off because no knowledge matched (gaps worth writing an answer for); and
 * the knowledge replies leaned on most.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-insights:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const raw = Number(new URL(request.url).searchParams.get('days'))
    const days = Number.isFinite(raw) ? Math.min(90, Math.max(1, Math.floor(raw))) : 30

    const [stats, feedback, gaps] = await Promise.all([
      supabase.rpc('ai_agent_stats', { p_account: accountId, p_days: days }),
      supabase.rpc('ai_feedback_summary', { p_account: accountId, p_days: days }),
      supabase.rpc('ai_knowledge_gaps', { p_account: accountId, p_days: days }),
    ])
    if (stats.error) {
      console.error('[ai/insights] stats failed:', stats.error)
      return NextResponse.json({ error: t('ai.insightsFailed') }, { status: 500 })
    }
    // Ratings are a bonus: if that function isn't there yet, the rest still shows.
    if (gaps.error) console.error('[ai/insights] gaps failed, using the basic list:', gaps.error)
    if (feedback.error) console.error('[ai/insights] feedback summary failed:', feedback.error)

    // How many of each agent's saved checks passed on their last run.
    const { data: caseRows } = await supabase.from('ai_eval_cases').select('agent_id, last_result').eq('account_id', accountId)
    const checks = new Map<string, { passing: number; ran: number; total: number }>()
    for (const c of (caseRows ?? []) as { agent_id: string; last_result: { status?: string } | null }[]) {
      const row = checks.get(c.agent_id) ?? { passing: 0, ran: 0, total: 0 }
      row.total += 1
      if (c.last_result) {
        row.ran += 1
        if (c.last_result.status === 'same') row.passing += 1
      }
      checks.set(c.agent_id, row)
    }
    // Nudges sent to quiet customers, per agent.
    const since = new Date(Date.now() - days * 86_400_000).toISOString()
    const { data: nudgeRows } = await supabase.from('ai_reply_log').select('agent_id').eq('account_id', accountId).eq('outcome', 'followup').gte('created_at', since).limit(5000)
    const followups: Record<string, number> = {}
    for (const r of (nudgeRows ?? []) as { agent_id: string | null }[]) if (r.agent_id) followups[r.agent_id] = (followups[r.agent_id] ?? 0) + 1
    return NextResponse.json({
      days,
      ...(stats.data as Record<string, unknown>),
      // Gaps v2 (no match, unverified, weak match; answered ones hidden). Falls back to the plain list from the stats.
      ...(gaps.error ? {} : { gaps: gaps.data }),
      feedback: feedback.error ? { agents: [], down: [], up: [] } : feedback.data,
      checks: Object.fromEntries(checks),
      followups,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
