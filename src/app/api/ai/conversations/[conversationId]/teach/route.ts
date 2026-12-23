import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadAgentConfig } from '@/lib/ai/config'
import { extractAnswer } from '@/lib/ai/suggestions'
import { AiError } from '@/lib/ai/types'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

// "Teach the AI": after the AI handed a chat over and a teammate answered, offer to turn that answer into knowledge.
//   GET  → { available, question }              cheap lookup, no AI call
//   POST { action: 'extract' }                  → { answer } or { skip }   one AI call, only when someone asks
//   POST { action: 'accept' | 'dismiss' }       → { ok }                   records the choice so the prompt never returns
// Nothing is saved to the knowledge here: the person reviews and saves in the usual Q&A dialog.

type Handoff = { agent_id: string | null; question: string; created_at: string }

async function latestHandoff(conversationId: string): Promise<Handoff | null> {
  const { data } = await supabaseAdmin()
    .from('ai_reply_log')
    .select('agent_id, question, created_at')
    .eq('conversation_id', conversationId)
    .eq('outcome', 'handoff')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const h = data as { agent_id: string | null; question: string | null; created_at: string } | null
  return h?.question?.trim() ? { agent_id: h.agent_id, question: h.question.trim(), created_at: h.created_at } : null
}

async function visible(supabase: Awaited<ReturnType<typeof requireRole>>['supabase'], accountId: string, id: string) {
  const { data } = await supabase.from('conversations').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
  return Boolean(data)
}

export async function GET(_request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { conversationId: id } = await params
    if (!(await visible(supabase, accountId, id))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const none = NextResponse.json({ available: false })
    const handoff = await latestHandoff(id)
    if (!handoff?.agent_id) return none
    const db = supabaseAdmin()
    const [{ count }, { data: decided }] = await Promise.all([
      db.from('messages').select('id', { count: 'exact', head: true })
        .eq('conversation_id', id).eq('sender_type', 'agent').eq('ai_generated', false).neq('content_type', 'event')
        .not('content_text', 'is', null).gt('created_at', handoff.created_at),
      db.from('ai_knowledge_suggestions').select('status').eq('account_id', accountId).eq('conversation_id', id).maybeSingle(),
    ])
    const status = (decided as { status: string } | null)?.status
    if (!count || (status && status !== 'pending')) return none
    return NextResponse.json({ available: true, question: handoff.question })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const { conversationId: id } = await params
    const body = (await request.json().catch(() => null)) as { action?: unknown } | null
    const action = body?.action
    if (action !== 'extract' && action !== 'accept' && action !== 'dismiss') return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    if (!(await visible(supabase, accountId, id))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const handoff = await latestHandoff(id)
    if (!handoff?.agent_id) return NextResponse.json({ error: 'Nothing to teach from this chat' }, { status: 404 })
    const db = supabaseAdmin()

    if (action === 'extract') {
      const limit = checkRateLimit(`ai-teach:${userId}`, RATE_LIMITS.aiDraft)
      if (!limit.success) return rateLimitResponse(limit)
      const config = await loadAgentConfig(db, accountId, { agentId: handoff.agent_id }, { requireActive: true })
      if (!config) return NextResponse.json({ skip: 'unavailable' })
      try {
        const out = await extractAnswer(db, config, {
          account_id: accountId, conversation_id: id, agent_id: handoff.agent_id, question: handoff.question, handoff_at: handoff.created_at,
        })
        return NextResponse.json('answer' in out ? { question: handoff.question, answer: out.answer } : { skip: out.skip })
      } catch (e) {
        if (e instanceof AiError && (e.code === 'ai_plan_feature' || e.code === 'ai_credits_exhausted')) return NextResponse.json({ skip: 'no_credits' })
        throw e
      }
    }

    const status = action === 'accept' ? 'accepted' : 'dismissed'
    const decision = { status, decided_at: new Date().toISOString(), decided_by: userId }
    const { data: existing } = await db.from('ai_knowledge_suggestions').select('id').eq('account_id', accountId).eq('conversation_id', id).maybeSingle()
    const { error } = existing
      ? await db.from('ai_knowledge_suggestions').update(decision).eq('id', (existing as { id: string }).id)
      : await db.from('ai_knowledge_suggestions').insert({
          account_id: accountId, conversation_id: id, agent_id: handoff.agent_id, question: handoff.question.slice(0, 500), suggested_answer: '', ...decision,
        })
    if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
