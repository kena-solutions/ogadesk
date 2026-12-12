// /api/integrations/inbox-actions
//   GET  - the connected integrations that offer inbox actions (teammates who can send messages). Names and ids only.
//   POST - { integration_id, action, values, conversation_id? }: run one inbox action as the signed-in teammate.
//          The tool really runs (a person pressed the button, so no approval), and is logged in ai_tool_calls.

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { executeIntegrationTool, redact, type IntegrationRow, type ToolRow } from '@/lib/ai/tools/registry'
import type { ToolResult } from '@/lib/integrations/context'
import { calendarConfig } from '@/lib/ai/tools/executors/google-calendar'
import { capOutput } from '@/lib/ai/tools/types'
import { integrationError, readJson } from '@/lib/integrations/http'
import { PROVIDERS, buildArguments, inboxAction } from '@/lib/integrations/providers'
import { bookingMessage, paymentMessage } from '@/lib/integrations/send-details'
import { sendMessageToConversation, SendMessageError } from '@/lib/whatsapp/send-message'

export async function GET() {
  try {
    const ctx = await requireRole('agent')
    const { data } = await ctx.supabase
      .from('integrations')
      .select('id, kind, name, config')
      .eq('account_id', ctx.accountId)
      .eq('status', 'connected')
      .in('kind', PROVIDERS.map((p) => p.kind))
      .order('created_at')
    // Names and ids only. A Google Calendar also lists the calendars in use, so "Book now" can offer a choice.
    const integrations = (data ?? []).map((r) => {
      const base = { id: r.id as string, kind: r.kind as string, name: r.name as string }
      if (r.kind !== 'google_calendar') return base
      const cfg = calendarConfig((r.config as Record<string, unknown> | null) ?? {})
      const calendars = cfg.calendars.map((c) => ({ id: c.id, name: c.name }))
      const defaultCalendarId = cfg.calendar_id === 'primary' ? (cfg.calendars.find((c) => c.primary)?.id ?? 'primary') : cfg.calendar_id
      return { ...base, calendars, defaultCalendarId }
    })
    return NextResponse.json({ integrations })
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
    const requestedConversation = typeof body.conversation_id === 'string' ? body.conversation_id : null
    const sendToChat = body.send_to_chat === true
    const locale = typeof body.locale === 'string' && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(body.locale) ? body.locale : 'en'
    const values: Record<string, string> = {}
    if (body.values && typeof body.values === 'object' && !Array.isArray(body.values)) {
      for (const [k, v] of Object.entries(body.values as Record<string, unknown>)) if (typeof v === 'string') values[k] = v.slice(0, 2000)
    }

    const db = supabaseAdmin()
    // The conversation the button was pressed in (must be this workspace's); it gives the contact and is where results are posted.
    let conversationId: string | null = null
    let contactId: string | null = null
    if (requestedConversation) {
      const { data: conv } = await db.from('conversations').select('id, contact_id').eq('id', requestedConversation).eq('account_id', ctx.accountId).maybeSingle()
      if (conv) {
        conversationId = conv.id as string
        contactId = (conv.contact_id as string | null) ?? null
      }
    }
    const { data: me } = await db.from('workspace_members').select('full_name').eq('account_id', ctx.accountId).eq('user_id', ctx.userId).maybeSingle()
    const actorName = ((me as { full_name?: string | null } | null)?.full_name ?? '').trim() || null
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
    let out: ToolResult
    try {
      out = await executeIntegrationTool(db, integration as IntegrationRow, tool as ToolRow, built.args, { context: { accountId: ctx.accountId, source: 'staff', actorId: ctx.userId, actorName, conversationId, contactId } })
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

    const d = out.isError ? undefined : out.data
    const link = d?.kind === 'payment' ? d.link : d?.kind === 'booking' ? (d.meetLink ?? d.htmlLink) : null

    // Post the details to the customer in this chat. A failure here (e.g. WhatsApp's 24-hour window) never undoes the booking.
    let sent: { ok: boolean; error?: string; text: string } | null = null
    if (d && sendToChat && conversationId) {
      const message = d.kind === 'booking' ? bookingMessage(d, locale) : paymentMessage(d, locale)
      try {
        await sendMessageToConversation(db, ctx.accountId, { conversationId, messageType: 'text', contentText: message, senderId: ctx.userId, pauseAi: false })
        sent = { ok: true, text: message }
      } catch (e) {
        sent = { ok: false, error: e instanceof SendMessageError || e instanceof Error ? e.message : 'The message could not be sent.', text: message }
      }
    }
    return NextResponse.json({ ok: !out.isError, result: text, link, data: d ?? null, sent })
  } catch (err) {
    return integrationError(err, 'POST /api/integrations/inbox-actions')
  }
}
