import { describe, expect, it } from 'vitest'

import { cleanSaved } from './saved-blocks'

describe('cleanSaved', () => {
  it('keeps valid blocks and drops unknown ones', () => {
    const blocks = cleanSaved([{ type: 'text', text: 'hi' }, { type: 'script' }, null, { type: 'divider' }])!
    expect(blocks.map((b) => b.type)).toEqual(['text', 'divider'])
  })
  it('is null when nothing valid is left, or it is not a list', () => {
    expect(cleanSaved([{ type: 'nope' }])).toBeNull()
    expect(cleanSaved('text')).toBeNull()
    expect(cleanSaved([])).toBeNull()
  })
  it('keeps at most twenty', () => {
    expect(cleanSaved(Array.from({ length: 30 }, () => ({ type: 'divider' })))).toHaveLength(20)
  })
})
