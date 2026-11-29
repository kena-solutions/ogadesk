// /api/integrations/inbox-actions
//   GET  - the connected integrations that offer inbox actions (teammates who can send messages). Names and ids only.
//   POST - { integration_id, action, values, conversation_id? }: run one inbox action as the signed-in teammate.
//          The tool really runs (a person pressed the button, so no approval), and is logged in ai_tool_calls.

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { executeIntegrationTool, redact, type IntegrationRow, type ToolRow } from '@/lib/ai/tools/registry'
import { capOutput } from '@/lib/ai/tools/types'
import { integrationError, readJson } from '@/lib/integrations/http'
import { PROVIDERS, buildArguments, inboxAction } from '@/lib/integrations/providers'

export async function GET() {
  try {
    const ctx = await requireRole('agent')
    const { data } = await ctx.supabase
      .from('integrations')
      .select('id, kind, name')
      .eq('account_id', ctx.accountId)
      .eq('status', 'connected')
      .in('kind', PROVIDERS.map((p) => p.kind))
      .order('created_at')
    return NextResponse.json({ integrations: data ?? [] })
  } catch (err) {
    return integrationError(err, 'GET /api/integrations/inbox-actions')
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent')
    const rl = checkRateLimit(`inboxAction:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })

    const integrationId = typeof body.integration_id === 'string' ? body.integration_id : ''
    const actionKey = typeof body.action === 'string' ? body.action : ''
    const conversationId = typeof body.conversation_id === 'string' ? body.conversation_id : null
    const values: Record<string, string> = {}
    if (body.values && typeof body.values === 'object' && !Array.isArray(body.values)) {
      for (const [k, v] of Object.entries(body.values as Record<string, unknown>)) if (typeof v === 'string') values[k] = v.slice(0, 2000)
    }

    const db = supabaseAdmin()
    const { data: integration } = await db
      .from('integrations')
      .select('id, kind, name, status, config, secrets')
      .eq('id', integrationId)
      .eq('account_id', ctx.accountId)
      .maybeSingle()
    if (!integration || integration.status !== 'connected') return NextResponse.json({ error: 'This integration is not connected.' }, { status: 404 })
    const action = inboxAction(integration.kind as string, actionKey)
    if (!action) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    const built = buildArguments(action, values)
    if (built.missing) return NextResponse.json({ error: `Missing: ${built.missing}` }, { status: 400 })

    const { data: tool } = await db
      .from('integration_tools')
      .select('id, integration_id, name, title, description, input_schema, kind, enabled, auto_approve, config')
      .eq('integration_id', integration.id)
      .eq('name', action.tool)
      .maybeSingle()
    if (!tool) return NextResponse.json({ error: 'This integration does not have that tool.' }, { status: 404 })

    const started = Date.now()
    let out: { text: string; isError: boolean }
    try {
      out = await executeIntegrationTool(db, integration as IntegrationRow, tool as ToolRow, built.args)
    } catch (e) {
      out = { text: e instanceof Error ? e.message : 'The integration could not be reached.', isError: true }
    }
    const text = capOutput(out.text)
    const ms = Date.now() - started
    await db.from('ai_tool_calls').insert({
      account_id: ctx.accountId, conversation_id: conversationId, tool_id: tool.id, integration_id: integration.id,
      tool_name: `${integration.name} · ${tool.title || tool.name}`, mode: 'manual', kind: tool.kind, arguments: redact(built.args),
      status: out.isError ? 'error' : 'ok', result: text.slice(0, 2000), error: out.isError ? text.slice(0, 300) : null, duration_ms: ms,
      decided_by: ctx.userId, decided_at: new Date().toISOString(), summary: `Inbox action: ${action.key}`,
    })
    await db.from('integrations').update(out.isError ? { last_error_at: new Date().toISOString(), last_error: text.slice(0, 300) } : { last_ok_at: new Date().toISOString() }).eq('id', integration.id)

    const link = action.result === 'link' && !out.isError ? (() => { try { return (JSON.parse(text) as { link?: string }).link ?? null } catch { return null } })() : null
    return NextResponse.json({ ok: !out.isError, result: text, link })
  } catch (err) {
    return integrationError(err, 'POST /api/integrations/inbox-actions')
  }
}
