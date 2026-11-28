import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from './admin-client'
import { loadAgentConfig } from './config'
import { buildSystemPrompt } from './defaults'
import { retrieveKnowledge } from './knowledge'
import { loadPlatformPrompt, personaPrompt } from './persona'
import { runGeneration } from './run'
import type { EvalObserved } from './evals'
import { parseAgentInput } from './agent-input'
import type { AiConfig } from './types'

/**
 * Lay an unsaved setup (the editor's form) over an agent's loaded config: instructions, persona, name and, on the
 * business's own key, the model. Anything else (channels, knowledge, handoff) does not change an answer. A draft that
 * doesn't validate is ignored.
 */
export function applyDraft(config: AiConfig, draft: unknown): AiConfig {
  const parsed = parseAgentInput(draft, { partial: true })
  if ('error' in parsed) return config
  const d = parsed.data
  const next: AiConfig = { ...config }
  if ('system_prompt' in d) next.systemPrompt = d.system_prompt ?? null
  if (d.name) next.agentName = d.name
  if (config.source !== 'platform' && d.model) next.model = d.model
  if (['persona_gender', 'persona_tone', 'persona_behaviour', 'persona_avoid', 'persona_never'].some((k) => k in d)) {
    next.persona = {
      gender: 'persona_gender' in d ? d.persona_gender ?? null : config.persona?.gender ?? null,
      tone: 'persona_tone' in d ? d.persona_tone ?? null : config.persona?.tone ?? null,
      behaviour: 'persona_behaviour' in d ? d.persona_behaviour ?? null : config.persona?.behaviour ?? null,
      avoid: 'persona_avoid' in d ? d.persona_avoid ?? null : config.persona?.avoid ?? null,
      never: 'persona_never' in d ? d.persona_never ?? null : config.persona?.never ?? null,
    }
  }
  return next
}

/**
 * Ask an agent one question the way a customer would: the same path as the Playground and the live bot (retrieval,
 * the auto-reply prompt, the agent's provider), with no tools and nothing written to any conversation. Returns what
 * it did. Throws AiError when the agent can't be loaded or the provider fails, so the caller can report it.
 */
export async function runAgentOnQuestion(
  db: SupabaseClient,
  accountId: string,
  agentId: string,
  question: string,
  /** An unsaved setup to try instead of the saved one ("run checks before saving"). */
  draft?: unknown,
): Promise<EvalObserved | null> {
  const loaded = await loadAgentConfig(db, accountId, { agentId }, { requireActive: false })
  if (!loaded) return null
  const config = draft === undefined ? loaded : applyDraft(loaded, draft)
  const knowledge = await retrieveKnowledge(db, accountId, config, question, { sourceIds: config.knowledgeSourceIds ?? null })
  const platform = personaPrompt(await loadPlatformPrompt(supabaseAdmin()), config.persona, config.agentName)
  const systemPrompt = buildSystemPrompt({ userPrompt: config.systemPrompt, mode: 'auto_reply', knowledge, platform })
  const { text, handoff } = await runGeneration(supabaseAdmin(), {
    config, systemPrompt, messages: [{ role: 'user', content: question }], accountId,
    conversationId: null, mode: 'playground', agentId, tools: null,
  })
  return {
    handoff: Boolean(handoff) || !text.trim(),
    reply: text,
    source_titles: Array.from(new Set(knowledge.map((k) => (k.title ?? '').trim()).filter(Boolean))),
  }
}
