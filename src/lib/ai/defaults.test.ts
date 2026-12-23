import { describe, expect, it } from 'vitest'
import { buildSystemPrompt } from './defaults'

describe('buildSystemPrompt dashes rule', () => {
  it.each(['draft', 'auto_reply', 'playground'] as const)('is present in %s mode', (mode) => {
    expect(buildSystemPrompt({ userPrompt: null, mode })).toContain('never use em dashes')
  })
})
