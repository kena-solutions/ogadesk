// ============================================================
// Proactive follow-up: when a customer goes quiet after the AI's last message, an agent that has "Nudge quiet
// customers" on sends ONE short, friendly message. Off by default, per agent.
//
// Safe by construction (each is a skip, never a send):
//   - WhatsApp only, and only inside the 24 h window (free-text WhatsApp is refused after it), with a margin
//   - one nudge per conversation, claimed with an atomic UPDATE so two cron runs never double send
//   - nothing when a person has taken the chat, the AI is paused, the contact is blocked, plan-archived or
//     unreachable, or the customer replied while the message was being written
//   - only between 08:00 and 20:00 in the workspace's time zone
//   - the same fact check as auto-replies: a nudge that states a fact nobody gave the AI is dropped
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js'

import { isBlocked, isPlanArchived } from '@/lib/contacts/block-guard'
import { engineSendText } from '@/lib/flows/meta-send'
import { isWithinHours, type ChatHours } from '@/lib/hours'
import { loadAgentConfig } from './config'
import { buildConversationContext } from './context'
import { buildSystemPrompt } from './defaults'
import { checkGrounding } from './grounding'
import { loadPlatformPrompt, personaPrompt } from './persona'
import { logAiReply } from './reply-log'
import { runGeneration } from './run'
import type { ChatMessage } from './types'

/** The hours nudges may go out, in the workspace time zone (not a setting: simple and polite). */
export const FOLLOWUP_HOURS: ChatHours = { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], from: '08:00', to: '20:00' }
/** WhatsApp's free-text window; nudges stop a little before it closes. */
export const WINDOW_MARGIN_MS = (24 * 60 - 15) * 60_000

export const FOLLOWUP_RULE =
  "The customer has not replied for a while. Write ONE short, friendly message (at most two sentences) that picks the conversation back up: check whether they still need help, or gently remind them what you were discussing. Do not repeat your last message, do not apologise, and do not add any new facts, prices, dates or links."

export interface FollowupCandidate {
  conversation_id: string
  account_id: string
  contact_id: string
  agent_id: string
}

export type FollowupResult = 'sent' | 'skipped'

export interface FollowupDeps {
  now?: () => Date
}

/** Try to send one follow-up for a candidate. Never throws. */
export async function sendFollowup(db: SupabaseClient, cand: FollowupCandidate, deps: FollowupDeps = {}): Promise<FollowupResult> {
  const now = deps.now ?? (() => new Date())
  try {
    const config = await loadAgentConfig(db, cand.account_id, { agentId: cand.agent_id }, { requireActive: true })
    if (!config || !config.autoReplyEnabled) return 'skipped'

    const [{ data: agent }, { data: conv }, { data: contact }, { data: account }] = await Promise.all([
      db.from('ai_agents').select('followup_after_hours, followup_tag_id').eq('id', cand.agent_id).maybeSingle(),
      db.from('conversations').select('id, status, channel, assigned_agent_id, ai_autoreply_disabled, ai_followup_count, last_inbound_at').eq('id', cand.conversation_id).eq('account_id', cand.account_id).maybeSingle(),
      db.from('contacts').select('blocked_at, plan_archived_at, wa_status').eq('id', cand.contact_id).eq('account_id', cand.account_id).maybeSingle(),
      db.from('accounts').select('timezone, owner_user_id').eq('id', cand.account_id).maybeSingle(),
    ])
    const a = agent as { followup_after_hours: number | null; followup_tag_id: string | null } | null
    const c = conv as { status: string; channel: string; assigned_agent_id: string | null; ai_autoreply_disabled: boolean; ai_followup_count: number; last_inbound_at: string | null } | null
    const ct = contact as { blocked_at: string | null; plan_archived_at: string | null; wa_status: string | null } | null
    const acct = account as { timezone: string | null; owner_user_id: string | null } | null
    if (!a?.followup_after_hours || !c || !ct || !acct?.owner_user_id) return 'skipped'
    if (c.status !== 'open' || c.channel !== 'whatsapp' || c.assigned_agent_id || c.ai_autoreply_disabled || c.ai_followup_count > 0) return 'skipped'
    if (isBlocked(ct) || isPlanArchived(ct) || ct.wa_status === 'unreachable') return 'skipped'
    // The free-text window: from the customer's last message.
    if (!c.last_inbound_at || now().getTime() - Date.parse(c.last_inbound_at) > WINDOW_MARGIN_MS) return 'skipped'
    if (!isWithinHours(FOLLOWUP_HOURS, acct.timezone || 'UTC', now())) return 'skipped'
    if (a.followup_tag_id) {
      const { data: tagged } = await db.from('contact_tags').select('id').eq('contact_id', cand.contact_id).eq('tag_id', a.followup_tag_id).limit(1).maybeSingle()
      if (!tagged) return 'skipped'
    }

    // Claim the one nudge. Whoever flips the count wins; everyone else stops here.
    const { data: claimed } = await db
      .from('conversations')
      .update({ ai_followup_count: 1, ai_followup_at: now().toISOString() })
      .eq('id', cand.conversation_id)
      .eq('ai_followup_count', 0)
      .eq('status', 'open')
      .eq('ai_autoreply_disabled', false)
      .is('assigned_agent_id', null)
      .select('id')
    if (!claimed || claimed.length === 0) return 'skipped'

    const history = await buildConversationContext(db, cand.conversation_id)
    if (history.length === 0 || history[history.length - 1].role !== 'assistant') return 'skipped'
    // Providers answer a user turn: a closing instruction (not customer text) asks for the nudge.
    const messages: ChatMessage[] = [...history, { role: 'user', content: '(The customer has not replied. Write the follow-up message now.)' }]

    const platform = personaPrompt(await loadPlatformPrompt(db), config.persona, config.agentName)
    const systemPrompt = `${buildSystemPrompt({ userPrompt: config.systemPrompt, mode: 'auto_reply', knowledge: [], platform })}\n\n${FOLLOWUP_RULE}`
    const { text, handoff } = await runGeneration(db, {
      config, systemPrompt, messages, accountId: cand.account_id, conversationId: cand.conversation_id, mode: 'auto_reply', agentId: cand.agent_id, tools: null,
    })
    const reply = text.trim()
    if (handoff || !reply) return 'skipped'
    if (checkGrounding(reply, [systemPrompt, ...history.map((m) => m.content)]).unsupported.length > 0) return 'skipped'

    // The customer may have written (or a person stepped in) while this was being written: then no nudge.
    const { data: latest } = await db.from('messages').select('sender_type, ai_generated').eq('conversation_id', cand.conversation_id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    const last = latest as { sender_type: string; ai_generated: boolean } | null
    if (!last || last.sender_type === 'customer' || !last.ai_generated) return 'skipped'

    await engineSendText({
      accountId: cand.account_id, userId: acct.owner_user_id, conversationId: cand.conversation_id, contactId: cand.contact_id,
      text: reply, aiGenerated: true, aiAgentId: cand.agent_id,
    })
    await logAiReply(db, { accountId: cand.account_id, agentId: cand.agent_id, conversationId: cand.conversation_id, outcome: 'followup' })
    return 'sent'
  } catch (err) {
    console.error('[ai followup] failed:', err instanceof Error ? err.message : err)
    return 'skipped'
  }
}

/** Find the chats due a nudge and send them (a few at a time, bounded for the cron's time budget). */
export async function runFollowups(db: SupabaseClient, opts: { limit?: number; concurrency?: number } & FollowupDeps = {}): Promise<{ candidates: number; sent: number }> {
  const { data, error } = await db.rpc('ai_followup_candidates', { p_limit: opts.limit ?? 20 })
  if (error) {
    console.error('[ai followup] listing chats failed:', error.message)
    return { candidates: 0, sent: 0 }
  }
  const queue = [...((data ?? []) as FollowupCandidate[])]
  const candidates = queue.length
  let sent = 0
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      if ((await sendFollowup(db, c, opts)) === 'sent') sent++
    }
  }
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 3, candidates) }, worker))
  return { candidates, sent }
}
