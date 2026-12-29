// ============================================================
// POST /api/automations/ai   (agent+)
//
//   { instruction, draft: { name, description, trigger_type, trigger_config, steps }, history? }
//     → { draft | null, reply, issues }
//
// Writes or changes the automation on the builder's canvas. Nothing is saved: the person presses Save.
// Errors come back as { error: <code> }: ai_plan_feature, ai_credits_exhausted, ai_unavailable, ai_bad_output,
// ai_too_big, too_long, invalid, rate_limited.
// ============================================================

import { NextResponse } from 'next/server'

import { AiError } from '@/lib/ai/types'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { automationModel, editAutomation, MAX_HISTORY, MAX_INSTRUCTION, type AiTurn, type AutomationDraft } from '@/lib/automations/ai-builder'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadAutomationOptions } from '@/lib/automations/options'
import { isValidTimeZone } from '@/lib/automations/time-of-day'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const maxDuration = 200

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const user = checkRateLimit(`ai-automation:${userId}`, RATE_LIMITS.aiAutomation)
    if (!user.success) return rateLimitResponse(user)
    const team = checkRateLimit(`ai-automation-acct:${accountId}`, RATE_LIMITS.aiAutomationAccount)
    if (!team.success) return rateLimitResponse(team)

    const body = obj(await request.json().catch(() => null))
    const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
    const draft = obj(body.draft)
    if (!instruction || typeof draft.trigger_type !== 'string' || !Array.isArray(draft.steps)) {
      return NextResponse.json({ error: 'invalid' }, { status: 400 })
    }
    if (instruction.length > MAX_INSTRUCTION) return NextResponse.json({ error: 'too_long' }, { status: 400 })
    const current: AutomationDraft = {
      name: typeof draft.name === 'string' ? draft.name.slice(0, 120) : '',
      description: typeof draft.description === 'string' ? draft.description.slice(0, 500) : '',
      trigger_type: draft.trigger_type,
      trigger_config: obj(draft.trigger_config),
      steps: draft.steps as AutomationDraft['steps'],
    }
    const history = (Array.isArray(body.history) ? body.history : [])
      .slice(-MAX_HISTORY)
      .map(obj)
      .filter((t) => typeof t.instruction === 'string' && typeof t.reply === 'string') as unknown as AiTurn[]

    const db = supabaseAdmin()
    const [ask, options, account] = await Promise.all([
      automationModel(db, accountId),
      loadAutomationOptions(db, accountId),
      db.from('accounts').select('timezone').eq('id', accountId).maybeSingle(),
    ])
    const zone = (account.data as { timezone?: string | null } | null)?.timezone
    const timezone = isValidTimeZone(zone) ? zone : 'UTC'
    return NextResponse.json(await editAutomation(ask, { instruction, current, history, options, timezone }))
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.code }, { status: err.status >= 400 && err.status < 600 ? err.status : 502 })
    return toErrorResponse(err)
  }
}
