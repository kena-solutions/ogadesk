import { describe, it, expect, vi } from 'vitest'

vi.mock('./admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('./config', () => ({ loadAgentConfig: vi.fn() }))
vi.mock('./knowledge', () => ({ retrieveKnowledge: vi.fn() }))
vi.mock('./persona', () => ({ loadPlatformPrompt: vi.fn(), personaPrompt: vi.fn() }))
vi.mock('./run', () => ({ runGeneration: vi.fn() }))

import { applyDraft } from './evals-run'
import type { AiConfig } from './types'

const base = (over: Partial<AiConfig> = {}): AiConfig => ({
  provider: 'openai', model: 'gpt-own', baseUrl: null, apiKey: 'k', source: 'own', systemPrompt: 'saved', isActive: true,
  autoReplyEnabled: true, autoReplyMaxPerConversation: null, handoffAgentId: null, embeddingsApiKey: null,
  agentName: 'Asa', persona: { gender: null, tone: 'warm', behaviour: null, avoid: null, never: null },
  ...over,
})

describe('applyDraft', () => {
  it('lays the unsaved instructions, name and persona over the saved setup', () => {
    const out = applyDraft(base(), { system_prompt: 'new rules', name: 'Bisi', persona_tone: 'formal' })
    expect(out.systemPrompt).toBe('new rules')
    expect(out.agentName).toBe('Bisi')
    expect(out.persona).toEqual({ gender: null, tone: 'formal', behaviour: null, avoid: null, never: null })
  })

  it('only changes the model on the business\'s own key', () => {
    expect(applyDraft(base(), { model: 'gpt-new' }).model).toBe('gpt-new')
    expect(applyDraft(base({ source: 'platform' }), { model: 'gpt-new' }).model).toBe('gpt-own')
  })

  it('ignores a draft that does not validate, and fields it does not carry', () => {
    const c = base()
    expect(applyDraft(c, { name: 'x'.repeat(200) })).toBe(c)
    expect(applyDraft(c, { channels: ['web_chat'] }).systemPrompt).toBe('saved')
  })
})
