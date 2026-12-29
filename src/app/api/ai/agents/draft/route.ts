// ============================================================
// POST /api/ai/agents/draft   (admin+)
//
//   { prompt, kind? }                   → { draft }   a new agent from a description
//   { instruction, current, kind? }     → { draft }   the agent in the editor, changed
//
// Nothing is saved. Errors come back as { error: <code> } like the template writers'.
// ============================================================

import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { draftAgent, type AgentDraftCurrent } from '@/lib/ai/agent-draft'
import { AiError } from '@/lib/ai/types'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { MAX_PROMPT } from '@/lib/templates/ai-email'

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-agent-draft:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as { prompt?: unknown; instruction?: unknown; current?: unknown; kind?: unknown } | null
    const current = body?.current && typeof body.current === 'object' ? (body.current as AgentDraftCurrent) : null
    const instruction = current ? body?.instruction : body?.prompt
    if (typeof instruction !== 'string' || !instruction.trim()) return NextResponse.json({ error: 'invalid' }, { status: 400 })
    if (instruction.length > MAX_PROMPT) return NextResponse.json({ error: 'too_long' }, { status: 400 })

    const db = supabaseAdmin()
    const { data: account } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
    const brand = ((account as { name?: string } | null)?.name ?? '').replace(/["\n\r]/g, ' ').slice(0, 80)
    const draft = await draftAgent(db, accountId, { instruction, current, kind: body?.kind === 'router' ? 'router' : 'agent', brand })
    return NextResponse.json({ draft })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.code }, { status: err.status >= 400 && err.status < 600 ? err.status : 502 })
    return toErrorResponse(err)
  }
}
