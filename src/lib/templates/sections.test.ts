import { describe, expect, it } from 'vitest'

import { blocksToCleanHtml, DEFAULT_STYLE, normalizeDoc } from './blocks'
import { SECTIONS, withNewIds } from './sections'

describe('sections', () => {
  it.each(SECTIONS.map((s) => [s.id, s] as const))('%s builds blocks the editor accepts, with unique ids', (_id, section) => {
    const blocks = section.build()
    expect(blocks.length).toBeGreaterThan(0)
    const doc = normalizeDoc({ blocks })!
    expect(doc.blocks).toHaveLength(blocks.length)
    expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length)
    expect(blocksToCleanHtml({ style: DEFAULT_STYLE, blocks })).toContain('<table')
  })

  it('withNewIds gives a copy its own ids and leaves the original alone', () => {
    const blocks = SECTIONS[1]!.build()
    const copy = withNewIds(blocks)
    expect(copy.map((b) => b.type)).toEqual(blocks.map((b) => b.type))
    expect(copy.some((b, i) => b.id === blocks[i]!.id)).toBe(false)
  })
})
