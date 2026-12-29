import { describe, expect, it } from 'vitest'

import { allBlocks } from './block-tree'
import { blocksToCleanHtml, DEFAULT_STYLE, normalizeDoc } from './blocks'
import { EMPTY_BRAND } from '@/lib/brand/types'
import { SECTION_GROUPS, SECTIONS, withNewIds } from './sections'

describe('sections', () => {
  it.each(SECTIONS.map((s) => [s.id, s] as const))('%s builds blocks the editor accepts, with unique ids', (_id, section) => {
    const blocks = section.build()
    expect(blocks.length).toBeGreaterThan(0)
    const doc = normalizeDoc({ blocks })!
    expect(doc.blocks).toHaveLength(blocks.length)
    const ids = allBlocks(blocks).map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(JSON.parse(JSON.stringify(doc.blocks))).toEqual(JSON.parse(JSON.stringify(normalizeDoc({ blocks: doc.blocks })!.blocks)))
    expect(blocksToCleanHtml({ style: DEFAULT_STYLE, blocks })).toContain('<table')
  })

  it('withNewIds gives a copy its own ids and leaves the original alone', () => {
    const blocks = SECTIONS.find((x) => x.id === 'image_left')!.build()
    const copy = withNewIds(blocks)
    expect(copy.map((b) => b.type)).toEqual(blocks.map((b) => b.type))
    expect(copy.some((b, i) => b.id === blocks[i]!.id)).toBe(false)
    expect(allBlocks(copy).some((b) => allBlocks(blocks).some((o) => o.id === b.id))).toBe(false)
  })

  it('fills the logo and social icons from the brand', () => {
    const brand = { ...EMPTY_BRAND, logoUrl: 'https://cdn.test/logo.png', social: [{ network: 'instagram' as const, url: 'https://instagram.com/acme' }] }
    const json = JSON.stringify(SECTIONS.find((x) => x.id === 'header_social')!.build(brand))
    expect(json).toContain('https://cdn.test/logo.png')
    expect(json).toContain('instagram.com/acme')
    expect(JSON.stringify(SECTIONS.find((x) => x.id === 'header_social')!.build(null))).not.toContain('cdn.test')
  })

  it('offers every group', () => {
    for (const g of SECTION_GROUPS) expect(SECTIONS.some((s) => s.group === g)).toBe(true)
  })
})
