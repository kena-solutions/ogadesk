// One assistant turn: save the person's message, connect the workspace tools as them, run the model (platform providers,
// credits and failover via runGeneration), save the reply, and report progress through `emit` (the route turns events into
// server-sent events). Kept free of HTTP so it can be tested and reused.
import type { SupabaseClient } from '@supabase/supabase-js'

import { checkAiAdminGate } from '@/lib/ai/admin-gate'
import { loadPlatformPrompt } from '@/lib/ai/persona'
import { platformCredits, runGeneration } from '@/lib/ai/run'
import { AiError, type AiConfig, type ChatMessage } from '@/lib/ai/types'
import type { AccountRole } from '@/lib/auth/roles'
import { getAssistantKey } from './managed-key'
import { connectWorkspaceTools, createRuntime, runApproved, type AssistantEvent, type Connection } from './mcp-bridge'
import { buildAssistantPrompt, pickUseCases } from './prompt'
import { redactArgs } from './risk'
import { domainsFor, type Recent } from './tool-groups'
import { CORRECTION_NOTE, settleReply } from './claims'

export type ServerEvent =
  | AssistantEvent
  | { type: 'conversation'; id: string; title: string }
  | { type: 'text'; text: string }
  | { type: 'text_delta'; text: string }
  | { type: 'text_reset' }
  | { type: 'notice'; kind: 'upgrade' | 'unavailable' | 'paused'; message: string }
  | { type: 'done'; messageId: string | null; credits: { used: number; limit: number | null; trial: boolean } | null }

export interface TurnInput {
  accountId: string
  userId: string
  role: AccountRole
  conversationId: string | null
  /** What the person typed. Empty for a continuation. */
  text: string
  /** The app, not the person, starts this turn: report what the approved actions did and carry on with the task. */
  continuation?: boolean
  pathname?: string | null
  locale?: string | null
  emit: (e: ServerEvent) => void
}

const PLATFORM_CONFIG: AiConfig = {
  provider: 'openai', model: '', baseUrl: null, apiKey: '', source: 'platform', systemPrompt: null, isActive: true,
  autoReplyEnabled: false, autoReplyMaxPerConversation: null, handoffAgentId: null, embeddingsApiKey: null,
}

type Part =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; label: string; ok: boolean; summary: string; link: string | null; verified?: boolean | null }
  | { type: 'approval'; id: string; tool: string; summary: string }
  | { type: 'notice'; kind: string; message: string }

const titleOf = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 60)

async function hasWhatsApp(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { count } = await db.from('whatsapp_config').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
  return (count ?? 0) > 0
}

/**
 * Text history for the model: only what was SAID. What the tools did goes in the system prompt as facts (whatHappened),
 * never into assistant messages, because a model copies the shape of its own earlier replies and would start writing
 * "(waiting for approval ...)" instead of calling the tool.
 */
export function toHistory(rows: Array<{ role: string; parts: Part[] }>): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const r of rows) {
    const parts = Array.isArray(r.parts) ? r.parts : []
    const text = parts.filter((p): p is Extract<Part, { type: 'text' }> => p.type === 'text').map((p) => p.text).join('\n').trim()
    if (text) out.push({ role: r.role === 'user' ? 'user' : 'assistant', content: text })
  }
  return out
}

/** What the tools already did in this chat, in plain facts, using the current state of each approval. */
export function whatHappened(rows: Array<{ role: string; parts: Part[] }>, approvals: ReadonlyMap<string, string>): string[] {
  const out: string[] = []
  for (const r of rows) {
    for (const p of Array.isArray(r.parts) ? r.parts : []) {
      if (p.type === 'tool') out.push(`${p.ok ? 'Done' : 'Failed'}: ${p.label}${p.link ? ` (${p.link})` : ''}${!p.ok && p.summary ? ` - ${p.summary.slice(0, 160)}` : ''}`)
      else if (p.type === 'approval') {
        const status = approvals.get(p.id) ?? 'pending'
        out.push(status === 'pending' ? `Waiting for the person to press Approve: ${p.summary}`
          : status === 'approved' ? `Approved and done: ${p.summary}`
            : status === 'rejected' ? `The person cancelled: ${p.summary}` : `Approved but it failed: ${p.summary}`)
      }
    }
  }
  return out
}

/** The last few things said and tools used, for keeping tool areas loaded across short follow-ups. */
export function recentOf(rows: Array<{ role: string; parts: Part[] }>): Recent {
  const texts: string[] = []
  const toolNames: string[] = []
  for (const r of rows) {
    for (const p of Array.isArray(r.parts) ? r.parts : []) {
      if (r.role === 'user' && p.type === 'text') texts.push(p.text)
      if (p.type === 'tool') toolNames.push(p.name)
      if (p.type === 'approval') toolNames.push(p.tool)
    }
  }
  return { texts: texts.slice(-4), toolNames: [...new Set(toolNames)].slice(-12) }
}

/** Approvals the person has decided that the assistant has not reported yet; they are marked reported so each is covered once. */
export async function takeReportableApprovals(db: SupabaseClient, conversationId: string, userId: string): Promise<Array<{ id: string; summary: string; status: string; result: { text?: string; verified?: boolean | null; note?: string } | null }>> {
  const { data } = await db.from('assistant_approvals').select('id, summary, status, result').eq('conversation_id', conversationId).eq('user_id', userId).in('status', ['approved', 'failed'])
  const rows = ((data ?? []) as Array<{ id: string; summary: string; status: string; result: Record<string, unknown> | null }>).filter((r) => r.result?.reported !== true)
  await Promise.all(rows.map((r) => db.from('assistant_approvals').update({ result: { ...(r.result ?? {}), reported: true } }).eq('id', r.id)))
  return rows as Array<{ id: string; summary: string; status: string; result: { text?: string; verified?: boolean | null; note?: string } | null }>
}

/** The hidden message that starts a continuation turn. Facts about the outcome, taken from the stored result. */
export function continuationMessage(items: Array<{ summary: string; status: string; result: { text?: string; verified?: boolean | null; note?: string } | null }>): string {
  const lines = items.map((i) => {
    const r = i.result
    if (i.status === 'approved' && r?.verified !== false) return `- Approved and done: ${i.summary}${r?.verified ? ` (verified by reading it back: ${r.note})` : ''}`
    if (i.status === 'approved') return `- Approved and it ran, but the check failed: ${i.summary} (${r?.note ?? 'the result did not match'})`
    return `- Approved but it failed: ${i.summary}${r?.text ? ` - ${r.text.slice(0, 200)}` : ''}`
  })
  return `[App update, not typed by the person] They pressed Approve. What happened:\n${lines.join('\n')}\nTell them the outcome in one or two plain sentences, including whether it was verified. If this completes what they originally asked, say it is complete. If steps of their request remain, carry on with them now by calling the tools. If something failed, say why and what you suggest.`
}

/** A tool call can carry a whole automation or form, far longer than a chat reply. */
const ASSISTANT_MAX_TOKENS = 4096

export async function runAssistantTurn(db: SupabaseClient, input: TurnInput): Promise<void> {
  const { accountId, userId, role, emit } = input

  const gate = await checkAiAdminGate(db, accountId)
  if (!gate.allowed) {
    emit({ type: 'notice', kind: 'paused', message: 'The assistant is paused right now. Please try again later.' })
    emit({ type: 'done', messageId: null, credits: null })
    return
  }

  // Conversation + the person's message.
  let conversationId = input.conversationId
  if (conversationId) {
    const { data } = await db.from('assistant_conversations').select('id').eq('id', conversationId).eq('user_id', userId).eq('account_id', accountId).maybeSingle()
    if (!data) conversationId = null
  }
  if (input.continuation && !conversationId) { emit({ type: 'done', messageId: null, credits: null }); return }
  if (!conversationId) {
    const title = titleOf(input.text)
    const { data, error } = await db.from('assistant_conversations').insert({ account_id: accountId, user_id: userId, title }).select('id').single()
    if (error || !data) throw new Error(`assistant conversation: ${error?.message ?? 'not created'}`)
    conversationId = (data as { id: string }).id
    emit({ type: 'conversation', id: conversationId, title })
  }
  // A continuation has nothing from the person to save; first see whether there is anything to report at all.
  const reportable = input.continuation ? await takeReportableApprovals(db, conversationId, userId) : []
  if (input.continuation && reportable.length === 0) { emit({ type: 'done', messageId: null, credits: null }); return }
  if (!input.continuation) await db.from('assistant_messages').insert({ conversation_id: conversationId, account_id: accountId, role: 'user', parts: [{ type: 'text', text: input.text }] })

  const parts: Part[] = []
  let conn: Connection | null = null
  const send = (e: ServerEvent) => {
    if (e.type === 'tool_result') parts.push({ type: 'tool', name: e.name, label: e.label, ok: e.ok, summary: e.summary, link: e.link, verified: e.verified })
    if (e.type === 'approval') parts.push({ type: 'approval', id: e.id, tool: e.tool, summary: e.summary })
    emit(e)
  }

  try {
    const [{ key, scopes }, whatsapp, platform, histRows, ws, approvalRows] = await Promise.all([
      getAssistantKey(db, accountId, userId, role),
      hasWhatsApp(db, accountId),
      loadPlatformPrompt(db),
      db.from('assistant_messages').select('role, parts').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(20),
      db.from('accounts').select('name, use_cases').eq('id', accountId).maybeSingle(),
      db.from('assistant_approvals').select('id, status').eq('conversation_id', conversationId),
    ])
    const credits = await platformCredits(db, accountId, 'assistant')
    conn = await connectWorkspaceTools(key, scopes, { hasWhatsAppConnection: whatsapp })
    const rows = [...((histRows.data ?? []) as Array<{ role: string; parts: Part[] }>)].reverse()
    const approvalStatus = new Map(((approvalRows.data ?? []) as Array<{ id: string; status: string }>).map((a) => [a.id, a.status]))
    let approvalsThisTurn = 0
    const runtime = createRuntime(conn, domainsFor(input.text, input.pathname, recentOf(rows)), {
      emit: (e) => { if (e.type === 'approval') approvalsThisTurn++; send(e) },
      requestApproval: async (tool, args, summary) => {
        const { data, error } = await db.from('assistant_approvals').insert({ conversation_id: conversationId, account_id: accountId, user_id: userId, tool, args, summary }).select('id').single()
        if (error || !data) throw new Error(`approval: ${error?.message ?? 'not saved'}`)
        return (data as { id: string }).id
      },
      audit: async (tool, args, ok, error) => { await db.from('assistant_audit').insert({ account_id: accountId, user_id: userId, conversation_id: conversationId, tool, args: redactArgs(args), ok, error }) },
    })

    const history = toHistory(rows)
    if (input.continuation) history.push({ role: 'user', content: continuationMessage(reportable) })
    const systemPrompt = buildAssistantPrompt(platform, {
      workspaceName: (ws.data as { name?: string } | null)?.name ?? null, useCases: pickUseCases((ws.data as { use_cases?: unknown } | null)?.use_cases), plan: credits.trial ? 'free (trial)' : null, role,
      pathname: input.pathname, locale: input.locale, whatsappConnected: whatsapp, happened: whatHappened(rows, approvalStatus),
    })
    const stream = { delta: (text: string) => emit({ type: 'text_delta', text }), reset: () => emit({ type: 'text_reset' }) }
    const generate = async (prompt: string) => {
      const before = approvalsThisTurn
      const r = await runGeneration(db, { config: PLATFORM_CONFIG, systemPrompt: prompt, messages: history, accountId, conversationId: null, mode: 'assistant', tools: runtime, stream, maxTokens: ASSISTANT_MAX_TOKENS, minTimeoutMs: 60_000 })
      // In a continuation the outcome facts came from the app, so describing them is not a made-up claim.
      return { text: r.text.trim(), toolsRan: (r.toolsExecuted ?? 0) + reportable.length, approvals: approvalsThisTurn - before }
    }
    // A reply that claims an action ("waiting on your Approve") is only believed when a tool ran or a card was shown.
    const settled = await settleReply(await generate(systemPrompt), () => generate(`${systemPrompt}\n\n${CORRECTION_NOTE}`))
    if (settled.retried) console.warn(`[assistant] reply claimed an action without a tool (${settled.fabricated ? 'still, after retry' : 'fixed by retry'})`)
    const result = { text: settled.text }
    const text = result.text.trim()
    if (text) { parts.push({ type: 'text', text }); emit({ type: 'text', text }) }
    const after = await platformCredits(db, accountId, 'assistant').catch(() => null)
    const { data: saved } = await db.from('assistant_messages').insert({ conversation_id: conversationId, account_id: accountId, role: 'assistant', parts }).select('id').single()
    await db.from('assistant_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId)
    emit({ type: 'done', messageId: (saved as { id: string } | null)?.id ?? null, credits: after ? { used: after.used, limit: after.limit, trial: Boolean(after.trial) } : null })
  } catch (e) {
    const ai = e instanceof AiError ? e : null
    const message = ai?.code === 'ai_credits_exhausted' || ai?.code === 'ai_plan_feature'
      ? 'You have used your free assistant credits. Upgrade your plan to keep going.'
      : ai ? 'The assistant is unavailable right now. Please try again in a moment.' : 'Something went wrong. Please try again.'
    if (!ai) console.error('[assistant] turn failed:', e instanceof Error ? e.message : e)
    const kind = ai?.code === 'ai_credits_exhausted' || ai?.code === 'ai_plan_feature' ? 'upgrade' : 'unavailable'
    parts.push({ type: 'notice', kind, message })
    await db.from('assistant_messages').insert({ conversation_id: conversationId, account_id: accountId, role: 'assistant', parts })
    emit({ type: 'notice', kind, message })
    emit({ type: 'done', messageId: null, credits: null })
  } finally {
    await conn?.close()
  }
}

export interface ApprovalOutcome { ok: boolean; message: string; link: string | null; /** Read back after the change: true confirmed, false mismatch, null no check for this action. */ verified?: boolean | null }

/** Approve or cancel one waiting action. Only its owner may decide; each can be decided once. */
export async function decideApproval(db: SupabaseClient, args: { id: string; userId: string; accountId: string; role: AccountRole; approve: boolean }): Promise<ApprovalOutcome> {
  const { data } = await db.from('assistant_approvals').select('id, tool, args, summary, status, conversation_id').eq('id', args.id).eq('user_id', args.userId).eq('account_id', args.accountId).maybeSingle()
  const row = data as { id: string; tool: string; args: Record<string, unknown>; summary: string; status: string; conversation_id: string } | null
  if (!row) return { ok: false, message: 'That request was not found.', link: null }
  if (row.status !== 'pending') return { ok: false, message: 'That request was already handled.', link: null }
  // Claim it first so a double click cannot run it twice.
  const { data: claimed } = await db.from('assistant_approvals').update({ status: args.approve ? 'approved' : 'rejected', decided_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'pending').select('id')
  if (!claimed?.length) return { ok: false, message: 'That request was already handled.', link: null }
  if (!args.approve) return { ok: true, message: 'Cancelled. Nothing was changed.', link: null }

  let conn: Connection | null = null
  try {
    const { key, scopes } = await getAssistantKey(db, args.accountId, args.userId, args.role)
    conn = await connectWorkspaceTools(key, scopes, { hasWhatsAppConnection: await hasWhatsApp(db, args.accountId) })
    const r = await runApproved(conn, row.tool, row.args)
    const v = r.verification
    const failed = r.isError || v?.ok === false
    await db.from('assistant_approvals').update({ status: failed ? 'failed' : 'approved', result: { text: r.text.slice(0, 2000), verified: v ? v.ok : null, note: v?.note ?? null } }).eq('id', row.id)
    await db.from('assistant_audit').insert({ account_id: args.accountId, user_id: args.userId, conversation_id: row.conversation_id, tool: row.tool, args: redactArgs(row.args), ok: !failed, error: r.isError ? r.text.slice(0, 300) : v?.ok === false ? `verification: ${v.note}`.slice(0, 300) : null })
    if (r.isError) return { ok: false, message: r.text.slice(0, 300), link: null, verified: null }
    if (v?.ok === false) return { ok: false, message: `It ran, but when I checked: ${v.note}`, link: r.link, verified: false }
    return { ok: true, message: `Done: ${row.summary}`, link: r.link, verified: v ? true : null }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'failed'
    await db.from('assistant_approvals').update({ status: 'failed', result: { text: msg.slice(0, 500) } }).eq('id', row.id)
    return { ok: false, message: msg.slice(0, 300), link: null }
  } finally {
    await conn?.close()
  }
}
