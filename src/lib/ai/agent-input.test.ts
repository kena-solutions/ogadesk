import { describe, it, expect } from 'vitest'
import { parseAgentInput, parseIdList } from './agent-input'

describe('parseAgentInput', () => {
  it('fills defaults on create and requires a name', () => {
    expect(parseAgentInput({}, { partial: false })).toEqual({ error: 'name_required' })
    expect(parseAgentInput({ name: ' Sales ' }, { partial: false })).toEqual({
      data: {
        name: 'Sales',
        kind: 'agent',
        description: null,
        is_active: true,
        model: null,
        system_prompt: null,
        auto_reply_enabled: true,
        auto_reply_max_per_conversation: null,
        handoff_agent_id: null,
        channels: ['whatsapp', 'web_chat', 'email'],
        priority: 0,
        knowledge_mode: 'selected',
        reply_mode: 'fallback',
      persona_gender: null,
      persona_tone: null,
      persona_behaviour: null,
      persona_avoid: null,
      persona_never: null,
      },
    })
  })

  it('has no reply limit unless a number is given, and an agent that is on auto-replies', () => {
    const limit = (v: unknown) => {
      const out = parseAgentInput({ auto_reply_max_per_conversation: v }, { partial: true })
      return 'data' in out ? out.data.auto_reply_max_per_conversation : 'error'
    }
    expect(limit(null)).toBeNull()
    expect(limit('')).toBeNull()
    expect(limit(0)).toBe(1)
    expect(limit(7.9)).toBe(7)
    const make = (b: object) => {
      const out = parseAgentInput({ name: 'A', ...b }, { partial: false })
      return 'data' in out ? out.data.auto_reply_enabled : 'error'
    }
    expect(make({})).toBe(true)
    expect(make({ is_active: false })).toBe(false)
    expect(make({ auto_reply_enabled: false })).toBe(false)
  })

  it('treats the monthly AI limit as optional, with a floor', () => {
    const cap = (v: unknown) => {
      const out = parseAgentInput({ monthly_token_cap: v }, { partial: true })
      return 'data' in out ? out.data.monthly_token_cap : 'error'
    }
    expect(cap(null)).toBeNull()
    expect(cap('')).toBeNull()
    expect(cap(5)).toBe(1000)
    expect(cap(250000.7)).toBe(250000)
    expect(parseAgentInput({ name: 'x' }, { partial: true })).toEqual({ data: { name: 'x' } })
  })

  it('reads the actions setting: null means all on, unknown actions are dropped', () => {
    const actions = (v: unknown) => {
      const out = parseAgentInput({ actions: v }, { partial: true })
      return 'data' in out ? out.data.actions : 'error'
    }
    expect(actions(null)).toBeNull()
    expect(actions({ create_deal: { enabled: false }, hack: { enabled: true } })).toEqual({ create_deal: { enabled: false } })
    expect(parseAgentInput({ name: 'x' }, { partial: true })).toEqual({ data: { name: 'x' } })
  })

  it('reads the follow-up setting: off unless 1-20 hours, and a valid tag id', () => {
    const out = (b: object) => {
      const r = parseAgentInput(b, { partial: true })
      return 'data' in r ? r.data : 'error'
    }
    expect(out({ followup_after_hours: null })).toEqual({ followup_after_hours: null })
    expect(out({ followup_after_hours: 0 })).toEqual({ followup_after_hours: null })
    expect(out({ followup_after_hours: 6 })).toEqual({ followup_after_hours: 6 })
    expect(out({ followup_after_hours: 99 })).toEqual({ followup_after_hours: 20 })
    expect(out({ followup_tag_id: '11111111-1111-1111-1111-111111111111' })).toEqual({ followup_tag_id: '11111111-1111-1111-1111-111111111111' })
    expect(out({ followup_tag_id: 'nope' })).toEqual({ followup_tag_id: null })
  })

  it('keeps only the fields sent on update', () => {
    expect(parseAgentInput({ priority: 7, channels: ['web_chat', 'fax'] }, { partial: true })).toEqual({
      data: { priority: 7, channels: ['web_chat'] },
    })
  })

  it('clamps numbers and rejects bad values', () => {
    const out = parseAgentInput({ auto_reply_max_per_conversation: 999, priority: -500 }, { partial: true })
    expect(out).toEqual({ data: { auto_reply_max_per_conversation: 100, priority: -100 } })
    expect(parseAgentInput({ knowledge_mode: 'some' }, { partial: true })).toEqual({ error: 'knowledge_mode_invalid' })
    expect(parseAgentInput({ name: 'x'.repeat(81) }, { partial: true })).toEqual({ error: 'name_too_long' })
    expect(parseAgentInput({ name: '   ' }, { partial: true })).toEqual({ error: 'name_required' })
  })
})

describe('parseIdList', () => {
  it('dedupes strings and rejects non-arrays', () => {
    expect(parseIdList(['a', 'a', 3, '', 'b'])).toEqual(['a', 'b'])
    expect(parseIdList('a')).toBeNull()
  })

  it('trims persona fields, treats blank as inherit (null), and rejects over-long ones', () => {
    const ok = parseAgentInput({ name: 'Ada', persona_tone: '  warm ', persona_never: '   ', persona_gender: 'female' }, { partial: false })
    expect(ok).toMatchObject({ data: { persona_tone: 'warm', persona_never: null, persona_gender: 'female' } })
    expect(parseAgentInput({ name: 'Ada', persona_gender: 'x'.repeat(61) }, { partial: false })).toEqual({ error: 'persona_too_long' })
    expect(parseAgentInput({ persona_avoid: 'x'.repeat(1501) }, { partial: true })).toEqual({ error: 'persona_too_long' })
    // PATCH only touches what is sent.
    expect(parseAgentInput({ persona_tone: 'calm' }, { partial: true })).toEqual({ data: { persona_tone: 'calm' } })
  })
})

describe('parseAgentInput tool_integrations', () => {
  it('is only written when sent; null means every integration', () => {
    expect(parseAgentInput({ priority: 1 }, { partial: true })).toEqual({ data: { priority: 1 } })
    expect(parseAgentInput({ tool_integrations: null }, { partial: true })).toEqual({ data: { tool_integrations: null } })
    expect(parseAgentInput({ tool_integrations: ['a', 'a', 7, 'b'] }, { partial: true })).toEqual({ data: { tool_integrations: ['a', 'b'] } })
  })
})
