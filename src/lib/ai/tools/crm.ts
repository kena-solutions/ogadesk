// Built-in CRM actions an AI agent can take in a chat, on by default for every agent (no integration to set up):
//   tag_contact           label the customer with an existing tag (optionally only from a chosen few)
//   save_contact_details  fill in the customer's name, email or company when they are still empty
//   create_ticket         open a support ticket for the chat          (asks a teammate first)
//   create_deal           open a deal in the sales pipeline            (asks a teammate first)
// Tagging uses the same writer as automations, so "tag added" automations still fire. Ticket and deal go through the
// approval queue (ai_tool_calls.status = 'pending_approval', `builtin` set) and run when a teammate approves.
import type { SupabaseClient } from '@supabase/supabase-js'

import { addContactTagAndDispatch } from '@/lib/contacts/tag-events'
import { ensureOpenTicket } from '@/lib/tickets/ensure-ticket'
import { CRM_ACTIONS, CRM_ACTION_IDS, MAX_TAGS_LISTED, enabledActions, parseActions, type AgentActions, type CrmActionId } from './crm-actions'
export { CRM_ACTIONS, CRM_ACTION_IDS, enabledActions, parseActions }
export type { AgentActions, CrmActionId }
import type { ToolCall, ToolOutcome, ToolRuntime, ToolSpec } from './types'

function specFor(id: CrmActionId, tagNames: string[]): ToolSpec {
  const meta = CRM_ACTIONS[id]
  switch (id) {
    case 'tag_contact':
      return {
        name: meta.tool,
        description: `Label the customer with one of the existing tags when it clearly applies (for example their interest, plan or need). Never invent a tag. Available tags: ${tagNames.join(', ')}.`,
        inputSchema: { type: 'object', properties: { tag: { type: 'string', description: 'Exact name of an existing tag.' } }, required: ['tag'] },
      }
    case 'save_contact_details':
      return {
        name: meta.tool,
        description: "Save details the customer told you about themselves (name, email address, company) when we don't have them yet. Only save what they actually said.",
        inputSchema: { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string' }, company: { type: 'string' } } },
      }
    case 'create_ticket':
      return {
        name: meta.tool,
        description: 'Open a support ticket for this conversation when the customer has a problem a person must resolve. This needs a teammate to approve it first.',
        inputSchema: { type: 'object', properties: { title: { type: 'string', description: 'Short summary of the problem.' }, details: { type: 'string' } }, required: ['title'] },
      }
    case 'create_deal':
      return {
        name: meta.tool,
        description: 'Create a sales deal for this customer when they show clear buying interest. This needs a teammate to approve it first.',
        inputSchema: { type: 'object', properties: { title: { type: 'string', description: 'What the customer wants to buy.' }, value: { type: 'number', description: 'Expected value, if the customer stated one.' } }, required: ['title'] },
      }
  }
}

export interface CrmRunArgs {
  accountId: string
  conversationId: string | null
  id: CrmActionId
  args: Record<string, unknown>
  /** Tags the AI may use; null/empty = any existing tag. */
  allowedTagIds?: string[] | null
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Run one action now. Never throws; failures come back as isError text the model can relay. */
export async function runCrmAction(db: SupabaseClient, run: CrmRunArgs): Promise<{ text: string; isError: boolean }> {
  try {
    if (!run.conversationId) return { text: 'This action needs a conversation.', isError: true }
    const { data: conv } = await db.from('conversations').select('id, contact_id').eq('id', run.conversationId).eq('account_id', run.accountId).maybeSingle()
    const contactId = (conv as { contact_id?: string } | null)?.contact_id
    if (!contactId) return { text: 'The conversation was not found.', isError: true }

    switch (run.id) {
      case 'tag_contact': {
        const wanted = str(run.args.tag, 80).toLowerCase()
        if (!wanted) return { text: 'Say which tag.', isError: true }
        let q = db.from('tags').select('id, name').eq('account_id', run.accountId).limit(500)
        if (run.allowedTagIds && run.allowedTagIds.length > 0) q = q.in('id', run.allowedTagIds)
        const { data: tags } = await q
        const list = (tags ?? []) as { id: string; name: string }[]
        const hit = list.find((t) => t.name.trim().toLowerCase() === wanted)
        if (!hit) return { text: `There is no tag called "${str(run.args.tag, 80)}". Available: ${list.slice(0, MAX_TAGS_LISTED).map((t) => t.name).join(', ') || 'none'}.`, isError: true }
        const r = await addContactTagAndDispatch({ db, accountId: run.accountId, contactId, tagId: hit.id })
        return { text: r.added ? `Tagged the customer "${hit.name}".` : `The customer already has the tag "${hit.name}".`, isError: false }
      }
      case 'save_contact_details': {
        const { data: c } = await db.from('contacts').select('name, email, company, phone').eq('id', contactId).eq('account_id', run.accountId).maybeSingle()
        const cur = (c ?? {}) as { name?: string | null; email?: string | null; company?: string | null; phone?: string | null }
        const patch: Record<string, string> = {}
        const kept: string[] = []
        const name = str(run.args.name, 100)
        const email = str(run.args.email, 200).toLowerCase()
        const company = str(run.args.company, 100)
        // Only fill what is empty (a name that is just the phone number counts as empty): never overwrite what a person typed.
        const nameEmpty = !cur.name?.trim() || cur.name.replace(/\D/g, '') === (cur.phone ?? '').replace(/\D/g, '')
        if (name) {
          if (nameEmpty) patch.name = name
          else kept.push('name')
        }
        if (email) {
          if (!EMAIL_RE.test(email)) return { text: `"${email}" is not a valid email address.`, isError: true }
          if (cur.email?.trim()) kept.push('email')
          else patch.email = email
        }
        if (company) {
          if (cur.company?.trim()) kept.push('company')
          else patch.company = company
        }
        if (Object.keys(patch).length === 0) return { text: kept.length ? `Nothing changed: ${kept.join(', ')} already saved.` : 'No details to save.', isError: false }
        const { error } = await db.from('contacts').update(patch).eq('id', contactId).eq('account_id', run.accountId)
        if (error) return { text: 'Could not save the details.', isError: true }
        return { text: `Saved ${Object.keys(patch).join(', ')}${kept.length ? ` (${kept.join(', ')} already saved, left as is)` : ''}.`, isError: false }
      }
      case 'create_ticket': {
        const title = str(run.args.title, 200)
        if (!title) return { text: 'A ticket needs a short title.', isError: true }
        const target = await firstStage(db, run.accountId, 'support')
        if (!target) return { text: 'There is no support pipeline.', isError: true }
        const r = await ensureOpenTicket(db, { accountId: run.accountId, userId: target.owner, pipelineId: target.pipelineId, stageId: target.stageId, contactId, conversationId: run.conversationId, title, notes: str(run.args.details, 2000) || null })
        if (r.created) return { text: 'The ticket was opened.', isError: false }
        return r.reason === 'exists' ? { text: 'This chat already has an open ticket.', isError: false } : { text: 'Could not open the ticket.', isError: true }
      }
      case 'create_deal': {
        const title = str(run.args.title, 200)
        if (!title) return { text: 'A deal needs a short title.', isError: true }
        const target = await firstStage(db, run.accountId, 'sales')
        if (!target) return { text: 'There is no sales pipeline.', isError: true }
        const { data: existing } = await db.from('deals').select('id').eq('account_id', run.accountId).eq('conversation_id', run.conversationId).eq('pipeline_id', target.pipelineId).eq('status', 'open').limit(1).maybeSingle()
        if (existing) return { text: 'This chat already has an open deal.', isError: false }
        const { data: acct } = await db.from('accounts').select('default_currency').eq('id', run.accountId).maybeSingle()
        const value = Number(run.args.value)
        const { error } = await db.from('deals').insert({
          account_id: run.accountId, user_id: target.owner, pipeline_id: target.pipelineId, stage_id: target.stageId, contact_id: contactId,
          conversation_id: run.conversationId, title, value: Number.isFinite(value) && value > 0 ? value : 0,
          currency: (acct as { default_currency?: string } | null)?.default_currency ?? 'USD', status: 'open',
        })
        return error ? { text: 'Could not create the deal.', isError: true } : { text: 'The deal was created.', isError: false }
      }
    }
  } catch (e) {
    return { text: e instanceof Error ? e.message.slice(0, 200) : 'The action failed.', isError: true }
  }
}

/** The first open stage of the workspace's pipeline of a kind, and the owner used as the audit user. */
async function firstStage(db: SupabaseClient, accountId: string, kind: 'sales' | 'support'): Promise<{ pipelineId: string; stageId: string; owner: string } | null> {
  const [{ data: pipeline }, { data: acct }] = await Promise.all([
    db.from('pipelines').select('id').eq('account_id', accountId).eq('kind', kind).order('created_at', { ascending: true }).limit(1).maybeSingle(),
    db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle(),
  ])
  const pipelineId = (pipeline as { id?: string } | null)?.id
  const owner = (acct as { owner_user_id?: string } | null)?.owner_user_id
  if (!pipelineId || !owner) return null
  const { data: stage } = await db.from('pipeline_stages').select('id').eq('pipeline_id', pipelineId).is('outcome', null).order('position', { ascending: true }).limit(1).maybeSingle()
  const stageId = (stage as { id?: string } | null)?.id
  return stageId ? { pipelineId, stageId, owner } : null
}

export interface CrmToolContext {
  accountId: string
  conversationId: string | null
  agentId: string | null
  mode: 'auto_reply' | 'draft' | 'playground' | 'manual'
  actions?: AgentActions | null
}

const APPROVAL_TTL_MS = 24 * 3_600_000

/** The activity log is bookkeeping: a failure to write it must not break the reply. (Builders only run when awaited.) */
async function logCall(db: SupabaseClient, row: Record<string, unknown>): Promise<void> {
  try {
    await db.from('ai_tool_calls').insert(row)
  } catch {
    /* bookkeeping only */
  }
}

/** The built-in actions as a tool runtime, or null when none apply (all switched off, or no use case wants them). */
export async function loadCrmRuntime(db: SupabaseClient, ctx: CrmToolContext, deps: { now?: () => number } = {}): Promise<ToolRuntime | null> {
  try {
    const { data: acct } = await db.from('accounts').select('use_cases').eq('id', ctx.accountId).maybeSingle()
    let enabled = enabledActions(ctx.actions, (acct as { use_cases?: string[] } | null)?.use_cases)

    let tagNames: string[] = []
    if (enabled.includes('tag_contact')) {
      const allowed = ctx.actions?.tag_contact?.tag_ids
      let q = db.from('tags').select('name').eq('account_id', ctx.accountId).order('name').limit(MAX_TAGS_LISTED)
      if (allowed && allowed.length > 0) q = q.in('id', allowed)
      const { data } = await q
      tagNames = ((data ?? []) as { name: string }[]).map((t) => t.name)
      if (tagNames.length === 0) enabled = enabled.filter((a) => a !== 'tag_contact')
    }
    if (enabled.length === 0) return null

    const byTool = new Map<string, CrmActionId>(enabled.map((id) => [CRM_ACTIONS[id].tool, id]))
    const now = deps.now ?? Date.now
    const execute = async (call: ToolCall): Promise<ToolOutcome> => {
      const id = byTool.get(call.name)
      if (!id) return { content: `There is no tool called ${call.name}.`, isError: true }
      const meta = CRM_ACTIONS[id]
      const base = { account_id: ctx.accountId, conversation_id: ctx.conversationId, agent_id: ctx.agentId, builtin: id, tool_name: `OgaDesk · ${meta.title}`, mode: ctx.mode, kind: 'action' as const }
      const live = ctx.mode === 'auto_reply' || ctx.mode === 'manual'
      if (!live) {
        // Drafts and the playground never change customer data.
        await logCall(db, { ...base, status: 'proposed', arguments: call.arguments })
        return { content: ctx.mode === 'playground' ? 'Playground: this action was NOT run. Describe what would happen if it ran.' : 'Draft mode: actions are not run from drafts.', internal: true }
      }
      if (meta.approval === 'ask' && ctx.mode === 'auto_reply') {
        if (!ctx.conversationId) return { content: 'This action needs a conversation.', isError: true }
        await logCall(db, { ...base, status: 'pending_approval', arguments: call.arguments, expires_at: new Date(now() + APPROVAL_TTL_MS).toISOString() })
        return { content: 'This action needs a teammate to approve it first. It has NOT been done yet. Tell the customer you have passed the request to the team and someone will confirm shortly. Do not say it is done.', pendingApproval: true, internal: true }
      }
      const started = now()
      const out = await runCrmAction(db, { accountId: ctx.accountId, conversationId: ctx.conversationId, id, args: call.arguments, allowedTagIds: ctx.actions?.tag_contact?.tag_ids ?? null })
      await logCall(db, { ...base, status: out.isError ? 'error' : 'ok', arguments: call.arguments, result: out.text.slice(0, 2000), error: out.isError ? out.text.slice(0, 300) : null, duration_ms: now() - started })
      return { content: out.text, isError: out.isError, internal: true }
    }
    return { specs: enabled.map((id) => specFor(id, tagNames)), execute, maxRounds: 4 }
  } catch (e) {
    console.error('[ai crm tools] loading failed:', e instanceof Error ? e.message : e)
    return null
  }
}
