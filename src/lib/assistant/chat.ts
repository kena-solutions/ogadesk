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
import { domainsFor } from './tool-groups'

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
  text: string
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
  | { type: 'tool'; name: string; label: string; ok: boolean; summary: string; link: string | null }
  | { type: 'approval'; id: string; tool: string; summary: string }
  | { type: 'notice'; kind: string; message: string }

const titleOf = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 60)

async function hasWhatsApp(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { count } = await db.from('whatsapp_config').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
  return (count ?? 0) > 0
}

/** Text history for the model: what was said, plus a note of what the tools did, so it knows the current state of play. */
export function toHistory(rows: Array<{ role: string; parts: Part[] }>): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const r of rows) {
    const parts = Array.isArray(r.parts) ? r.parts : []
    const text = parts.filter((p): p is Extract<Part, { type: 'text' }> => p.type === 'text').map((p) => p.text).join('\n').trim()
    if (r.role === 'user') { if (text) out.push({ role: 'user', content: text }); continue }
    const notes = parts.flatMap((p) => p.type === 'tool' ? [`(${p.ok ? 'done' : 'failed'}: ${p.label})`] : p.type === 'approval' ? [`(waiting for approval: ${p.summary})`] : [])
    const content = [text, ...notes].filter(Boolean).join('\n')
    if (content) out.push({ role: 'assistant', content })
  }
  return out
}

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
  if (!conversationId) {
    const title = titleOf(input.text)
    const { data, error } = await db.from('assistant_conversations').insert({ account_id: accountId, user_id: userId, title }).select('id').single()
    if (error || !data) throw new Error(`assistant conversation: ${error?.message ?? 'not created'}`)
    conversationId = (data as { id: string }).id
    emit({ type: 'conversation', id: conversationId, title })
  }
  await db.from('assistant_messages').insert({ conversation_id: conversationId, account_id: accountId, role: 'user', parts: [{ type: 'text', text: input.text }] })

  const parts: Part[] = []
  let conn: Connection | null = null
  const send = (e: ServerEvent) => {
    if (e.type === 'tool_result') parts.push({ type: 'tool', name: e.name, label: e.label, ok: e.ok, summary: e.summary, link: e.link })
    if (e.type === 'approval') parts.push({ type: 'approval', id: e.id, tool: e.tool, summary: e.summary })
    emit(e)
  }

  try {
    const [{ key, scopes }, whatsapp, platform, histRows, ws] = await Promise.all([
      getAssistantKey(db, accountId, userId, role),
      hasWhatsApp(db, accountId),
      loadPlatformPrompt(db),
      db.from('assistant_messages').select('role, parts').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(20),
      db.from('accounts').select('name, use_cases').eq('id', accountId).maybeSingle(),
    ])
    const credits = await platformCredits(db, accountId, 'assistant')
    conn = await connectWorkspaceTools(key, scopes, { hasWhatsAppConnection: whatsapp })
    const runtime = createRuntime(conn, domainsFor(input.text, input.pathname), {
      emit: send,
      requestApproval: async (tool, args, summary) => {
        const { data, error } = await db.from('assistant_approvals').insert({ conversation_id: conversationId, account_id: accountId, user_id: userId, tool, args, summary }).select('id').single()
        if (error || !data) throw new Error(`approval: ${error?.message ?? 'not saved'}`)
        return (data as { id: string }).id
      },
      audit: async (tool, args, ok, error) => { await db.from('assistant_audit').insert({ account_id: accountId, user_id: userId, conversation_id: conversationId, tool, args: redactArgs(args), ok, error }) },
    })

    const history = toHistory([...((histRows.data ?? []) as Array<{ role: string; parts: Part[] }>)].reverse())
    const systemPrompt = buildAssistantPrompt(platform, {
      workspaceName: (ws.data as { name?: string } | null)?.name ?? null, useCases: pickUseCases((ws.data as { use_cases?: unknown } | null)?.use_cases), plan: credits.trial ? 'free (trial)' : null, role,
      pathname: input.pathname, locale: input.locale, whatsappConnected: whatsapp,
    })
    const result = await runGeneration(db, { config: PLATFORM_CONFIG, systemPrompt, messages: history, accountId, conversationId: null, mode: 'assistant', tools: runtime,
      stream: { delta: (text) => emit({ type: 'text_delta', text }), reset: () => emit({ type: 'text_reset' }) } })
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

export interface ApprovalOutcome { ok: boolean; message: string; link: string | null }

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
    await db.from('assistant_approvals').update({ status: r.isError ? 'failed' : 'approved', result: { text: r.text.slice(0, 2000) } }).eq('id', row.id)
    await db.from('assistant_audit').insert({ account_id: args.accountId, user_id: args.userId, conversation_id: row.conversation_id, tool: row.tool, args: redactArgs(row.args), ok: !r.isError, error: r.isError ? r.text.slice(0, 300) : null })
    return r.isError ? { ok: false, message: r.text.slice(0, 300), link: null } : { ok: true, message: `Done: ${row.summary}`, link: r.link }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'failed'
    await db.from('assistant_approvals').update({ status: 'failed', result: { text: msg.slice(0, 500) } }).eq('id', row.id)
    return { ok: false, message: msg.slice(0, 300), link: null }
  } finally {
    await conn?.close()
  }
}
