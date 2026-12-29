import { newId, type Block } from './blocks'

// Helpers for a document whose blocks may sit inside the columns of a Columns block (one level deep). Pure.

type Cols = Extract<Block, { type: 'columns' }>
export const isColumns = (b: Block): b is Cols => b.type === 'columns'

/** Where a block lives: at the top (`parent` null) or in a cell of a Columns block. */
export interface Place { parent: string | null; cell: number; index: number }

/** Every block, containers first, then their children. */
export function allBlocks(blocks: Block[]): Block[] {
  return blocks.flatMap((b) => (isColumns(b) ? [b, ...b.cells.flat()] : [b]))
}

export const countBlocks = (blocks: Block[]) => allBlocks(blocks).length

export function findBlock(blocks: Block[], id: string): Block | null {
  return allBlocks(blocks).find((b) => b.id === id) ?? null
}

export function placeOf(blocks: Block[], id: string): Place | null {
  const top = blocks.findIndex((b) => b.id === id)
  if (top >= 0) return { parent: null, cell: 0, index: top }
  for (const b of blocks) {
    if (!isColumns(b)) continue
    for (let c = 0; c < b.cells.length; c++) {
      const i = b.cells[c]!.findIndex((x) => x.id === id)
      if (i >= 0) return { parent: b.id, cell: c, index: i }
    }
  }
  return null
}

/** Applies `fn` to every block (children too) and keeps what it returns. */
export function mapBlocks(blocks: Block[], fn: (b: Block) => Block): Block[] {
  return blocks.map((b) => {
    const next = fn(b)
    return isColumns(next) ? { ...next, cells: next.cells.map((cell) => cell.map(fn)) } : next
  })
}

export const updateBlock = (blocks: Block[], id: string, patch: Record<string, unknown>): Block[] =>
  mapBlocks(blocks, (b) => (b.id === id ? ({ ...b, ...patch } as Block) : b))

export function removeBlock(blocks: Block[], id: string): Block[] {
  return blocks
    .filter((b) => b.id !== id)
    .map((b) => (isColumns(b) ? { ...b, cells: b.cells.map((cell) => cell.filter((x) => x.id !== id)) } : b))
}

/** Puts `items` at a place. A Columns block cannot go into a cell. */
export function insertAt(blocks: Block[], at: { parent: string | null; cell: number; index: number }, items: Block[]): Block[] {
  if (at.parent === null) return [...blocks.slice(0, at.index), ...items, ...blocks.slice(at.index)]
  const flat = items.filter((i) => !isColumns(i))
  return blocks.map((b) => {
    if (b.id !== at.parent || !isColumns(b)) return b
    const cells = b.cells.map((cell, c) => (c === at.cell ? [...cell.slice(0, at.index), ...flat, ...cell.slice(at.index)] : cell))
    return { ...b, cells }
  })
}

/** Moves one block to a place (indexes count the list without the moved block). Columns cannot move into columns. */
export function moveBlock(blocks: Block[], id: string, to: Place): Block[] {
  const block = findBlock(blocks, id)
  if (!block || (isColumns(block) && to.parent !== null) || to.parent === id) return blocks
  return insertAt(removeBlock(blocks, id), to, [block])
}

/** A copy with fresh ids, children included. */
export function cloneWithIds(b: Block): Block {
  const copy = { ...structuredClone(b), id: newId() } as Block
  return isColumns(copy) ? { ...copy, cells: copy.cells.map((cell) => cell.map((x) => ({ ...x, id: newId() }) as Block)) } : copy
}

/** Changes the layout, keeping content: extra columns' blocks move into the last remaining column. */
export function setLayout(b: Cols, layout: Cols['layout'], count: number): Cols {
  const cells: Block[][] = Array.from({ length: count }, (_, i) => b.cells[i] ?? [])
  if (b.cells.length > count) cells[count - 1] = [...cells[count - 1]!, ...b.cells.slice(count).flat()]
  return { ...b, layout, cells, backgrounds: Array.from({ length: count }, (_, i) => b.backgrounds[i] ?? '') }
}
