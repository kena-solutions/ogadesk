import { describe, it, expect } from 'vitest'
import { changesVersionedFields, diffFields, pickSnapshot } from './versions'

const row = {
  name: 'Asa', description: null, system_prompt: 'Be kind', model: null,
  persona_gender: null, persona_tone: 'warm', persona_behaviour: null, persona_avoid: null, persona_never: null,
  reply_mode: 'fallback', auto_reply_max_per_conversation: null, monthly_token_cap: null,
  knowledge_mode: 'selected', channels: ['whatsapp'], routing: null, is_active: true, priority: 3,
}

describe('versions', () => {
  it('detects a change to a versioned field, and ignores equal values and other fields', () => {
    expect(changesVersionedFields(row, { system_prompt: 'Be brief' })).toBe(true)
    expect(changesVersionedFields(row, { system_prompt: 'Be kind', persona_tone: 'warm' })).toBe(false)
    expect(changesVersionedFields(row, { is_active: false, priority: 9 })).toBe(false)
    expect(changesVersionedFields(row, { channels: ['whatsapp', 'web_chat'] })).toBe(true)
    expect(changesVersionedFields(row, { routing: null, description: '' })).toBe(true) // '' vs null counts: the editor sends null for empty
  })

  it('keeps only the versioned fields and the linked sources in a snapshot', () => {
    const snap = pickSnapshot(row, ['s1'])
    expect(snap.system_prompt).toBe('Be kind')
    expect(snap.source_ids).toEqual(['s1'])
    expect('is_active' in snap).toBe(false)
    expect('priority' in snap).toBe(false)
  })

  it('lists what changed between two setups', () => {
    const a = pickSnapshot(row, ['s1', 's2'])
    const b = pickSnapshot({ ...row, system_prompt: 'Be brief', persona_tone: 'formal' }, ['s2', 's1'])
    expect(diffFields(a, b)).toEqual(['system_prompt', 'persona_tone'])
    const c = pickSnapshot(row, ['s1'])
    expect(diffFields(a, c)).toEqual(['source_ids'])
    // Source links only matter when the agent reads selected sources.
    const all = pickSnapshot({ ...row, knowledge_mode: 'all' }, ['s1'])
    expect(diffFields(all, pickSnapshot({ ...row, knowledge_mode: 'all' }, []))).toEqual([])
  })
})
