// ============================================================
// Learn from teammates: when the AI handed a chat over and a teammate answered the customer, draft a short
// question-and-answer from that exchange for an admin to accept into the knowledge library.
//
// Safe by construction (a draft is never published; each of these is a skip):
//   - at most a few drafts per workspace per day, and none once the agent's monthly AI limit is used
//   - replies with personal details (emails, phone-like numbers) or too short to teach anything are not used
//   - the model may answer SKIP when the reply was specific to one customer (an order, a booking)
//   - every price, date, number or link in the draft must appear in the teammate's own words
//   - one look per chat: even a skipped chat is recorded so it is not examined again
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js'

import { loadAgentConfig } from './config'
import { checkGrounding } from './grounding'
import { runGeneration } from './run'
import type { AiConfig } from './types'

export const DAILY_DRAFTS_PER_ACCOUNT = 5
const MIN_REPLY_CHARS = 25
const MAX_REPLY_CHARS = 1500

export interface SuggestionCandidate {
  account_id: string
  conversation_id: string
  agent_id: string | null
  question: string
  handoff_at: string
}

export const SUGGEST_RULE = `You turn one real support exchange into a reusable knowledge-base answer.
You get the customer's question and what a teammate answered. Write the answer as the business would publish it
in its help centre: general (no customer names, no order or booking specifics), plain, and at most four sentences.
Use ONLY facts the teammate stated. Do not add prices, dates, numbers or links they did not give.
If the teammate's reply was specific to this one customer or does not teach a reusable answer, reply with exactly: SKIP
Reply with the answer text only, no preface.`

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i
const PHONE_LIKE = /\+?\d[\d\s().-]{7,}\d/

/** True when a teammate's text mentions personal details we must not turn into public knowledge. */
export function hasPersonalDetails(text: string): boolean {
  return EMAIL.test(text) || PHONE_LIKE.test(text)
}

/** The draft text if it is a usable answer, or null (SKIP, empty, or states a fact the teammate never gave). */
export function usableDraft(draft: string, teammateText: string): string | null {
  const text = draft.trim()
  if (!text || /^skip\b/i.test(text)) return null
  if (checkGrounding(text, [teammateText]).unsupported.length > 0) return null
  // The grounding check ignores single digits ("5 days"); a published answer must not change any number at all.
  const have: string[] = teammateText.match(/\d+/g) ?? []
  for (const n of text.match(/\d+/g) ?? []) if (!have.includes(n)) return null
  return text.slice(0, 4000)
}

export type Extracted = { answer: string } | { skip: 'too_short' | 'personal' | 'specific' }

/**
 * The reusable answer in what a teammate wrote after a handoff, or why there is none. Every guard lives here, so the
 * daily draft and the "Teach AI" button behave the same. May throw an AiError (no credits, provider down).
 */
export async function extractAnswer(db: SupabaseClient, config: AiConfig, cand: SuggestionCandidate): Promise<Extracted> {
  const { data: rows } = await db
    .from('messages')
    .select('content_text')
    .eq('conversation_id', cand.conversation_id)
    .eq('sender_type', 'agent')
    .eq('ai_generated', false)
    .neq('content_type', 'event')
    .not('content_text', 'is', null)
    .gt('created_at', cand.handoff_at)
    .order('created_at', { ascending: true })
    .limit(3)
  const teammateText = ((rows ?? []) as { content_text: string }[]).map((r) => r.content_text.trim()).filter(Boolean).join('\n').slice(0, MAX_REPLY_CHARS)
  if (teammateText.length < MIN_REPLY_CHARS) return { skip: 'too_short' }
  if (hasPersonalDetails(teammateText) || hasPersonalDetails(cand.question)) return { skip: 'personal' }

  const { text } = await runGeneration(db, {
    config,
    systemPrompt: SUGGEST_RULE,
    messages: [{ role: 'user', content: `Customer question:\n${cand.question}\n\nTeammate's answer:\n${teammateText}` }],
    accountId: cand.account_id,
    conversationId: cand.conversation_id,
    mode: 'draft',
    agentId: cand.agent_id,
    tools: null,
  })
  const answer = usableDraft(text, teammateText)
  return answer ? { answer } : { skip: 'specific' }
}

type Outcome = 'drafted' | 'skipped' | 'later'

/** Look at one handed-off chat. Records a row (pending or skipped) unless it should be retried later. Never throws. */
export async function draftSuggestion(db: SupabaseClient, cand: SuggestionCandidate): Promise<Outcome> {
  const record = async (status: 'pending' | 'skipped', answer = ''): Promise<Outcome> => {
    const { error } = await db.from('ai_knowledge_suggestions').insert({
      account_id: cand.account_id,
      conversation_id: cand.conversation_id,
      agent_id: cand.agent_id,
      question: cand.question.slice(0, 500),
      suggested_answer: answer,
      status,
    })
    // A concurrent run got there first (unique per chat): same result for us.
    if (error && error.code !== '23505') {
      console.error('[ai suggestions] save failed:', error.message)
      return 'later'
    }
    return status === 'pending' ? 'drafted' : 'skipped'
  }

  try {
    if (!cand.agent_id) return await record('skipped')

    const since = new Date(Date.now() - 86_400_000).toISOString()
    const { count } = await db
      .from('ai_knowledge_suggestions')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', cand.account_id)
      .eq('status', 'pending')
      .gte('created_at', since)
    if ((count ?? 0) >= DAILY_DRAFTS_PER_ACCOUNT) return 'later'

    const config = await loadAgentConfig(db, cand.account_id, { agentId: cand.agent_id }, { requireActive: true })
    if (!config) return await record('skipped')
    if (config.monthlyTokenCap) {
      const { data: used } = await db.rpc('ai_agent_month_tokens', { p_agent: cand.agent_id })
      if (Number(used ?? 0) >= config.monthlyTokenCap) return 'later'
    }

    const extracted = await extractAnswer(db, config, cand)
    return 'answer' in extracted ? await record('pending', extracted.answer) : await record('skipped')
  } catch (err) {
    console.error('[ai suggestions] failed:', err instanceof Error ? err.message : err)
    return 'later'
  }
}

/** Draft for the handed-off chats a teammate has answered (a few at a time, for the cron's time budget). */
export async function runSuggestions(db: SupabaseClient, opts: { limit?: number } = {}): Promise<{ candidates: number; drafted: number }> {
  const { data, error } = await db.rpc('ai_suggestion_candidates', { p_limit: opts.limit ?? 5 })
  if (error) {
    console.error('[ai suggestions] listing chats failed:', error.message)
    return { candidates: 0, drafted: 0 }
  }
  const list = (data ?? []) as SuggestionCandidate[]
  let drafted = 0
  for (const c of list) if ((await draftSuggestion(db, c)) === 'drafted') drafted++
  return { candidates: list.length, drafted }
}
