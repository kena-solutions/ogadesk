import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadAiConfig } from '@/lib/ai/config'
import { pickForRouter } from '@/lib/ai/router'
import { canSendMessages } from '@/lib/auth/roles'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { AGENT_COLUMNS, explainAgents, isRouter, routeAgent, type AiAgentRow, type RoutingContext } from '@/lib/ai/agents'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST /api/ai/routing/test  (any member)
 *
 * Body: { channel?, tag_ids?: string[], text?, at?: ISO time } - which AI
 * agent would answer such a conversation, and why each agent was or wasn't
 * used. Nothing is sent or stored. No AI call, except when a router is the
 * default: then it is asked which agent it would pick (uses AI credits).
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId, role } = await getCurrentAccount()
    const limit = checkRateLimit(`ai-routing-test:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const channel = body?.channel === 'web_chat' ? 'web_chat' : 'whatsapp'
    const tagIds = Array.isArray(body?.tag_ids) ? (body!.tag_ids as unknown[]).filter((x): x is string => typeof x === 'string') : []
    const text = typeof body?.text === 'string' ? body.text.slice(0, 2000) : ''
    const at = typeof body?.at === 'string' ? new Date(body.at) : new Date()
    if (Number.isNaN(at.getTime())) return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })

    const [{ data: rows, error }, { data: account }] = await Promise.all([
      supabase.from('ai_agents').select(AGENT_COLUMNS).eq('account_id', accountId),
      supabase.from('accounts').select('timezone').eq('id', accountId).maybeSingle(),
    ])
    if (error) return NextResponse.json({ error: t('ai.agents.loadFailed') }, { status: 500 })

    const agents = (rows ?? []) as unknown as AiAgentRow[]
    const context: RoutingContext = { tagIds, text, now: at, timezone: (account?.timezone as string | undefined) || 'UTC' }
    const target = { channel, context }
    const decision = routeAgent(agents, target)
    let chosen = decision.agent
    let router: string | null = null
    let considered = explainAgents(agents, target)
    // Viewers see that the router would decide, without spending a call on it.
    if (chosen && isRouter(chosen) && canSendMessages(role)) {
      router = chosen.name
      const db = supabaseAdmin()
      const workspace = await loadAiConfig(db, accountId, { requireActive: false })
      const pick = workspace ? await pickForRouter(db, { accountId, workspace, router: chosen, agents, target }) : null
      chosen = pick?.agent ?? null
      considered = considered.map((c) => (c.id === chosen?.id ? { ...c, status: 'chosen' as const } : c.status === 'chosen' ? { ...c, status: 'eligible' as const } : c))
    }
    return NextResponse.json({
      agent: chosen ? { id: chosen.id, name: chosen.name } : null,
      reason: decision.reason,
      router,
      matched: decision.matched ?? [],
      considered,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
