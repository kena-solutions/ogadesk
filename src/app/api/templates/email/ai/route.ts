// ============================================================
// POST /api/templates/email/ai   (admin+)
//
//   { mode: 'create', kind?, prompt }          → { subject, previewText, blocks }   a new email from a description
//   { mode: 'refine', blocks, instruction }    → { subject, previewText, blocks }   the current email, changed
//   { mode: 'rewrite', text, instruction }     → { text }                           one text of the email, rewritten
//
// Errors come back as { error: <code> }: ai_plan_feature, ai_credits_exhausted, ai_unavailable, ai_bad_output,
// ai_bad_input, ai_too_big, too_long, invalid, rate_limited.
// ============================================================

import { NextResponse } from 'next/server'

import { AiError } from '@/lib/ai/types'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { channelState } from '@/lib/channels/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getBrand } from '@/lib/brand/store'
import { generateEmail, MAX_PROMPT, MAX_TEXT, refineEmail, rewriteText } from '@/lib/templates/ai-email'

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const user = checkRateLimit(`ai-email:${userId}`, RATE_LIMITS.aiEmailTemplate)
    if (!user.success) return rateLimitResponse(user)
    const team = checkRateLimit(`ai-email-acct:${accountId}`, RATE_LIMITS.aiEmailTemplateAccount)
    if (!team.success) return rateLimitResponse(team)

    const db = supabaseAdmin()
    if (!(await channelState(db, accountId)).visible.includes('email')) return NextResponse.json({ error: 'unavailable' }, { status: 403 })

    const body = (await request.json().catch(() => null)) as { mode?: unknown; kind?: unknown; prompt?: unknown; blocks?: unknown; instruction?: unknown; text?: unknown; transactional?: unknown } | null
    const text = body?.mode === 'refine' || body?.mode === 'rewrite' ? body.instruction : body?.prompt
    if (typeof text !== 'string' || !text.trim()) return NextResponse.json({ error: 'invalid' }, { status: 400 })
    if (text.length > MAX_PROMPT) return NextResponse.json({ error: 'too_long' }, { status: 400 })

    const { data: account } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
    const brand = ((account as { name?: string } | null)?.name ?? '').replace(/["\n\r]/g, ' ').slice(0, 80)
    if (body?.mode === 'rewrite') {
      const original = typeof body.text === 'string' ? body.text : ''
      if (original.length > MAX_TEXT) return NextResponse.json({ error: 'too_long' }, { status: 400 })
      return NextResponse.json({ text: await rewriteText(db, accountId, { text: original, instruction: text, brand }) })
    }
    const { data: fields } = await db.from('custom_fields').select('field_name').eq('account_id', accountId).limit(30)
    const customFields = ((fields ?? []) as { field_name: string | null }[]).map((f) => (f.field_name ?? '').replace(/["{}|\n\r\\]/g, ' ').trim().slice(0, 40)).filter(Boolean)
    const brandKit = await getBrand(db, accountId).catch(() => null)
    const out = body?.mode === 'refine'
      ? await refineEmail(db, accountId, { doc: body.blocks, instruction: text, brand, customFields, brandKit, transactional: body.transactional === true })
      : await generateEmail(db, accountId, { kind: typeof body?.kind === 'string' ? body.kind : null, prompt: text, brand, customFields, brandKit })
    return NextResponse.json({ subject: out.subject, previewText: out.previewText, blocks: out.doc, params: out.params })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.code }, { status: err.status >= 400 && err.status < 600 ? err.status : 502 })
    return toErrorResponse(err)
  }
}
