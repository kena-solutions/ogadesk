// ============================================================
// POST /api/whatsapp/templates/ai   (admin+)
//
//   { mode: 'create', prompt }                    → { template, variable_defaults }   a whole template from a description
//   { mode: 'refine', current, instruction }      → { template, variable_defaults }   the form's template, changed
//   { mode: 'rewrite', text, instruction }        → { text }                          the body (or part of it), rewritten
//
// `template` holds name, category, language, header_type, header_content, body_text, footer_text, buttons and
// sample_values, already checked against Meta's rules. Nothing is submitted: the owner reviews and submits.
// Errors come back as { error: <code> } like the email writer's.
// ============================================================

import { NextResponse } from 'next/server'

import { AiError } from '@/lib/ai/types'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { channelState } from '@/lib/channels/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { MAX_PROMPT, MAX_TEXT, rewriteText } from '@/lib/templates/ai-email'
import { loadPersonalizeCatalog } from '@/lib/templates/personalize-catalog'
import { generateWhatsappTemplate, refineWhatsappTemplate, type CurrentTemplate } from '@/lib/whatsapp/ai-template'

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const user = checkRateLimit(`ai-wa:${userId}`, RATE_LIMITS.aiWhatsappTemplate)
    if (!user.success) return rateLimitResponse(user)
    const team = checkRateLimit(`ai-wa-acct:${accountId}`, RATE_LIMITS.aiWhatsappTemplateAccount)
    if (!team.success) return rateLimitResponse(team)

    const db = supabaseAdmin()
    if (!(await channelState(db, accountId)).visible.includes('whatsapp')) return NextResponse.json({ error: 'unavailable' }, { status: 403 })

    const body = (await request.json().catch(() => null)) as { mode?: unknown; prompt?: unknown; current?: unknown; instruction?: unknown; text?: unknown } | null
    const text = body?.mode === 'refine' || body?.mode === 'rewrite' ? body.instruction : body?.prompt
    if (typeof text !== 'string' || !text.trim()) return NextResponse.json({ error: 'invalid' }, { status: 400 })
    if (text.length > MAX_PROMPT) return NextResponse.json({ error: 'too_long' }, { status: 400 })

    const { data: account } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
    const brand = ((account as { name?: string } | null)?.name ?? '').replace(/["\n\r]/g, ' ').slice(0, 80)
    if (body?.mode === 'rewrite') {
      const original = typeof body.text === 'string' ? body.text : ''
      if (original.length > MAX_TEXT) return NextResponse.json({ error: 'too_long' }, { status: 400 })
      const extra = '\n- This is a WhatsApp template body. Keep {{1}}, {{2}} numbered in order, never first or last in the text. Keep it under 1024 characters.'
      return NextResponse.json({ text: await rewriteText(db, accountId, { text: original, instruction: text, brand, what: 'a WhatsApp message template', extra }) })
    }
    const { data: rows } = await db.from('custom_fields').select('id, field_name').eq('account_id', accountId).limit(30)
    const fields = ((rows ?? []) as { id: string; field_name: string | null }[])
      .map((f) => ({ id: f.id, field_name: (f.field_name ?? '').replace(/["{}|\n\r\\]/g, ' ').trim().slice(0, 40) }))
      .filter((f) => f.field_name)
    const catalog = await loadPersonalizeCatalog(db, accountId)
    const out = body?.mode === 'refine'
      ? await refineWhatsappTemplate(db, accountId, { current: (body.current ?? {}) as CurrentTemplate, instruction: text, brand, fields, catalog, lockName: (body.current as { locked?: boolean } | undefined)?.locked === true })
      : await generateWhatsappTemplate(db, accountId, { prompt: text, brand, fields, catalog })
    return NextResponse.json({ template: out.payload, variable_defaults: out.variable_defaults })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.code }, { status: err.status >= 400 && err.status < 600 ? err.status : 502 })
    return toErrorResponse(err)
  }
}
