import { describe, expect, it } from 'vitest'

import { allBlocks, cloneWithIds, findBlock, insertAt, moveBlock, placeOf, removeBlock, setLayout, updateBlock } from './block-tree'
import { blockRows, blocksToCleanHtml, DEFAULT_STYLE, newBlock, normalizeDoc, type Block } from './blocks'
import { DEVICE_CSS, withDeviceCss } from './html'

const t = (id: string): Block => ({ ...newBlock('text'), id }) as Block
const cols = (id: string, cells: Block[][]): Block => ({ ...newBlock('columns'), id, layout: cells.length === 3 ? '3' : '2', cells, backgrounds: cells.map(() => '') }) as Block
const doc = () => [t('a'), cols('c', [[t('x')], [t('y'), t('z')]]), t('b')]

describe('block tree', () => {
  it('finds and places blocks at either level', () => {
    expect(allBlocks(doc()).map((b) => b.id)).toEqual(['a', 'c', 'x', 'y', 'z', 'b'])
    expect(findBlock(doc(), 'z')?.id).toBe('z')
    expect(placeOf(doc(), 'z')).toEqual({ parent: 'c', cell: 1, index: 1 })
    expect(placeOf(doc(), 'b')).toEqual({ parent: null, cell: 0, index: 2 })
    expect(placeOf(doc(), 'nope')).toBeNull()
  })
  it('updates, removes, inserts and moves', () => {
    expect((findBlock(updateBlock(doc(), 'y', { text: 'hi' }), 'y') as { text: string }).text).toBe('hi')
    expect(allBlocks(removeBlock(doc(), 'y')).map((b) => b.id)).not.toContain('y')
    const ins = insertAt(doc(), { parent: 'c', cell: 0, index: 0 }, [t('n')])
    expect(placeOf(ins, 'n')).toEqual({ parent: 'c', cell: 0, index: 0 })
    const moved = moveBlock(doc(), 'a', { parent: 'c', cell: 1, index: 0 })
    expect(placeOf(moved, 'a')).toEqual({ parent: 'c', cell: 1, index: 0 })
    expect(placeOf(moveBlock(doc(), 'x', { parent: null, cell: 0, index: 0 }), 'x')?.parent).toBeNull()
  })
  it('never puts columns inside columns', () => {
    const inner = cols('k', [[], []])
    expect(placeOf(insertAt(doc(), { parent: 'c', cell: 0, index: 0 }, [inner]), 'k')).toBeNull()
    expect(placeOf(moveBlock(doc(), 'c', { parent: 'c', cell: 0, index: 0 }), 'c')?.parent).toBeNull()
  })
  it('copies with fresh ids and re-lays out', () => {
    const copy = cloneWithIds(doc()[1]!)
    const ids = allBlocks([copy]).map((b) => b.id)
    expect(new Set(ids).size).toBe(4)
    expect(ids).not.toContain('x')
    const three = setLayout(doc()[1] as never, '3', 3)
    expect(three.cells).toHaveLength(3)
    const one = setLayout(doc()[1] as never, '1', 1)
    expect(one.cells[0]!.map((b) => b.id)).toEqual(['x', 'y', 'z'])
  })
})

describe('columns in a document', () => {
  it('are read from input: layout, cell count, no nesting, shared block cap', () => {
    const out = normalizeDoc({ blocks: [{ type: 'columns', layout: '3', cells: [[{ type: 'text', text: 'a' }, { type: 'columns', layout: '2', cells: [[], []] }]], backgrounds: ['#ffffff', 'bad'] }] })
    const c = out!.blocks[0] as Extract<Block, { type: 'columns' }>
    expect(c.cells).toHaveLength(3)
    expect(c.cells[0]).toHaveLength(1)
    expect(c.backgrounds).toEqual(['#ffffff', '', ''])
    const many = normalizeDoc({ blocks: [{ type: 'columns', layout: '2', cells: [Array.from({ length: 150 }, () => ({ type: 'divider' })), []] }] })
    expect(allBlocks(many!.blocks).length).toBeLessThanOrEqual(100)
    expect((normalizeDoc({ blocks: [{ type: 'columns', layout: 'bogus' }] })!.blocks[0] as { layout: string }).layout).toBe('2')
  })
  it('render as side by side cells that survive the sanitiser and stack on mobile', () => {
    const c = cols('c', [[{ ...t('x'), text: 'Left' } as Block], [{ ...t('y'), text: 'Right' } as Block]])
    expect(blockRows(c, DEFAULT_STYLE)).toContain('class="ogd-col" width="50%"')
    const html = blocksToCleanHtml({ style: DEFAULT_STYLE, blocks: [c] })
    expect(html).toContain('class="ogd-col"')
    expect(html).toContain('Left')
    expect(html).toContain('valign="top"')
    expect(withDeviceCss(html)).toContain(DEVICE_CSS)
    expect(DEVICE_CSS).toContain('.ogd-col')
  })
})
