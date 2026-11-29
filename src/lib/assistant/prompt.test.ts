import { describe, expect, it } from 'vitest'

import type { PlatformPrompt } from '@/lib/ai/persona'
import { assistantName, buildAssistantPrompt, pickUseCases } from './prompt'

const empty: PlatformPrompt = { guardrails: null, name: null, gender: null, tone: null, behaviour: null, avoid: null, never: null, greetingStyle: null, languageRule: null, maxReplyChars: null, handoffRules: null }
const ws = { workspaceName: 'Acme', plan: 'free', role: 'admin', whatsappConnected: false, pathname: '/forms' }

describe('buildAssistantPrompt', () => {
  it('uses the admin-set name, never a hardcoded one', () => {
    const p = buildAssistantPrompt({ ...empty, name: 'Ada' }, ws)
    expect(p).toContain('You are Ada')
    expect(p).toContain('Your name is Ada')
    expect(p).not.toContain('You are Oga')
  })

  it('falls back when no name is set', () => {
    expect(assistantName(empty)).toBe('Oga')
    expect(buildAssistantPrompt(empty, ws)).toContain('You are Oga')
  })

  it('puts guardrails before persona before the working rules', () => {
    const p = buildAssistantPrompt({ ...empty, name: 'Ada', guardrails: 'Never give legal advice.', tone: 'warm' }, ws)
    expect(p.indexOf('Platform rules')).toBeLessThan(p.indexOf('Persona:'))
    expect(p.indexOf('Persona:')).toBeLessThan(p.indexOf('How to work:'))
    expect(p).toContain('Never give legal advice.')
  })

  it('tells it the role, plan and page', () => {
    const p = buildAssistantPrompt(empty, ws)
    expect(p).toContain("The person's role: admin")
    expect(p).toContain('Plan: free')
    expect(p).toContain('/forms')
  })
})

describe('use-case tailoring', () => {
  it('adds guidance only for the use cases the workspace picked', () => {
    const p = buildAssistantPrompt(empty, { ...ws, useCases: ['sales'] })
    expect(p).toContain('pipeline')
    expect(p).toContain('(sales)')
    expect(p).not.toContain('Customer support:')
    expect(p).not.toContain('Developer: building')
  })

  it('combines several use cases and says so', () => {
    const p = buildAssistantPrompt(empty, { ...ws, useCases: ['support', 'developer'] })
    expect(p).toContain('Customer support:')
    expect(p).toContain('Developer: building')
    expect(p).toContain('single best next step for each')
  })

  it('adds nothing when none are picked', () => {
    expect(buildAssistantPrompt(empty, { ...ws, useCases: [] })).not.toContain('How this workspace uses OgaDesk')
    expect(buildAssistantPrompt(empty, ws)).not.toContain('How this workspace uses OgaDesk')
  })

  it('picks only valid use cases from stored data', () => {
    expect(pickUseCases(['sales', 'nonsense', 'developer'])).toEqual(['developer', 'sales'].sort((a, b) => ['developer', 'support', 'sales', 'marketing'].indexOf(a) - ['developer', 'support', 'sales', 'marketing'].indexOf(b)))
    expect(pickUseCases(null)).toEqual([])
  })
})

describe('never claim an action it did not take', () => {
  it('tells the model that nothing happens unless it calls a tool, and not to write status lines', () => {
    const p = buildAssistantPrompt(empty, ws)
    expect(p).toContain('Nothing happens unless you call a tool')
    expect(p).toContain('THIS turn')
    expect(p).toContain('(waiting for approval ...)')
    expect(p).toContain('shows them an Approve/Cancel card by itself')
  })

  it('lists what already happened as facts, last twelve only, and omits the block when empty', () => {
    const many = Array.from({ length: 15 }, (_, i) => `Done: step ${i}`)
    const p = buildAssistantPrompt(empty, { ...ws, happened: many })
    expect(p).toContain('What already happened earlier in this chat')
    expect(p).toContain('- Done: step 14')
    expect(p).not.toContain('- Done: step 2\n')
    expect(buildAssistantPrompt(empty, ws)).not.toContain('What already happened')
  })
})
