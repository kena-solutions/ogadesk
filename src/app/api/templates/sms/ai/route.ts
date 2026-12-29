// ============================================================
// POST /api/templates/sms/ai   (admin+)
//
//   { mode: 'create', prompt, category? }              → { name, category, body, params }   a new message from a description
//   { mode: 'refine', body, instruction, category? }   → { name, category, body, params }   the current message, changed
//   `category` is the picker's current one (a hint): the writer decides the real one and the editor applies it.
//   { mode: 'rewrite', text, instruction }                  → { text }           the message (or part of it), rewritten
//
// Errors come back as { error: <code> } like the email writer's.
// ============================================================

import { NextResponse } from 'next/server'

import { AiError } from '@/lib/ai/types'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { cachedGate } from '@/lib/channels/gate-cache'
import { smsAccess } from '@/lib/channels/sms/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { MAX_PROMPT, MAX_TEXT, rewriteText } from '@/lib/templates/ai-email'
import { categoryOf } from '@/lib/templates/categories'
import { loadPersonalizeCatalog } from '@/lib/templates/personalize-catalog'
import { generateSms, refineSms } from '@/lib/templates/ai-sms'

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const user = checkRateLimit(`ai-sms:${userId}`, RATE_LIMITS.aiSmsTemplate)
    if (!user.success) return rateLimitResponse(user)
    const team = checkRateLimit(`ai-sms-acct:${accountId}`, RATE_LIMITS.aiSmsTemplateAccount)
    if (!team.success) return rateLimitResponse(team)

    const db = supabaseAdmin()
    if (!(await cachedGate(`sms:${accountId}`, async () => (await smsAccess(db, accountId)).enabled))) return NextResponse.json({ error: 'unavailable' }, { status: 403 })

    const body = (await request.json().catch(() => null)) as { mode?: unknown; prompt?: unknown; body?: unknown; instruction?: unknown; text?: unknown; category?: unknown; transactional?: unknown } | null
    const text = body?.mode === 'refine' || body?.mode === 'rewrite' ? body.instruction : body?.prompt
    if (typeof text !== 'string' || !text.trim()) return NextResponse.json({ error: 'invalid' }, { status: 400 })
    if (text.length > MAX_PROMPT) return NextResponse.json({ error: 'too_long' }, { status: 400 })

    const { data: account } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
    const brand = ((account as { name?: string } | null)?.name ?? '').replace(/["\n\r]/g, ' ').slice(0, 80)
    if (body?.mode === 'rewrite') {
      const original = typeof body.text === 'string' ? body.text : ''
      if (original.length > MAX_TEXT) return NextResponse.json({ error: 'too_long' }, { status: 400 })
      const extra = '\n- This is an SMS: keep it short (one 160-character part if possible), plain text, no markdown.'
      return NextResponse.json({ text: await rewriteText(db, accountId, { text: original, instruction: text, brand, what: 'an SMS message', extra }) })
    }
    const catalog = await loadPersonalizeCatalog(db, accountId)
    const category = categoryOf(body?.category) ?? (body?.transactional === true ? 'transactional' : 'marketing')
    const out = body?.mode === 'refine'
      ? await refineSms(db, accountId, { body: typeof body.body === 'string' ? body.body : '', instruction: text, category, brand, catalog })
      : await generateSms(db, accountId, { prompt: text, category, brand, catalog })
    return NextResponse.json({ name: out.name, category: out.category, body: out.body, params: out.params })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.code }, { status: err.status >= 400 && err.status < 600 ? err.status : 502 })
    return toErrorResponse(err)
  }
}
