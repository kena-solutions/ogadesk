import { describe, expect, it, vi } from 'vitest'

import { draftAgent, readAgentDraft } from './agent-draft'

const answer = JSON.stringify({ name: 'Booking assistant', description: 'Books visits', system_prompt: 'Help people book.', persona_tone: 'warm', keywords: ['book', 'book', 5] })

describe('readAgentDraft', () => {
  it('reads the setup, adds the safety rules and cleans the keywords', () => {
    const d = readAgentDraft(`Sure! ${answer}`)!
    expect(d.name).toBe('Booking assistant')
    expect(d.system_prompt).toContain('Help people book.')
    expect(d.system_prompt).toContain('Never ask for passwords')
    expect(d.persona_tone).toBe('warm')
    expect(d.keywords).toEqual(['book'])
  })
  it('gives a router only its sorting rules', () => {
    const d = readAgentDraft(answer, 'router')!
    expect(d.system_prompt).toBe('Help people book.')
    expect(d.persona_tone).toBe('')
    expect(d.keywords).toEqual([])
  })
  it('refuses an answer that is not a setup', () => {
    expect(readAgentDraft('no')).toBeNull()
    expect(readAgentDraft('{"name":"x"}')).toBeNull()
  })
})

describe('draftAgent', () => {
  it('sends the current setup when editing, and tries a bad answer once more', async () => {
    const call = vi.fn().mockResolvedValueOnce('nope').mockResolvedValueOnce(answer)
    const d = await draftAgent({} as never, 'acct', { instruction: 'be warmer', current: { name: 'Old', system_prompt: 'Old rules' } }, call)
    expect(d.name).toBe('Booking assistant')
    expect(call).toHaveBeenCalledTimes(2)
    expect(call.mock.calls[0][1]).toContain('Old rules')
  })
})
