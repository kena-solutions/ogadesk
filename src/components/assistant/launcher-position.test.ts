import { describe, expect, it } from 'vitest'

import { DRAG_THRESHOLD, didDrag, fromPixels, LAUNCHER_MARGIN, nudge, parseStored, serialize, toPixels } from './launcher-position'

const viewport = { width: 1000, height: 800 }
const size = { width: 48, height: 48 }

describe('toPixels / fromPixels', () => {
  it('puts the corners one margin from the edges, with the whole button on screen', () => {
    expect(toPixels({ fx: 0, fy: 0 }, viewport, size)).toEqual({ left: LAUNCHER_MARGIN, top: LAUNCHER_MARGIN })
    expect(toPixels({ fx: 1, fy: 1 }, viewport, size)).toEqual({ left: 1000 - 48 - LAUNCHER_MARGIN, top: 800 - 48 - LAUNCHER_MARGIN })
  })

  it('round-trips a position', () => {
    const px = toPixels({ fx: 0.25, fy: 0.75 }, viewport, size)
    const back = fromPixels(px.left, px.top, viewport, size)
    expect(back.fx).toBeCloseTo(0.25, 5)
    expect(back.fy).toBeCloseTo(0.75, 5)
  })

  it('clamps a drag that goes past any edge', () => {
    expect(fromPixels(-500, -500, viewport, size)).toEqual({ fx: 0, fy: 0 })
    expect(fromPixels(5000, 5000, viewport, size)).toEqual({ fx: 1, fy: 1 })
  })

  it('keeps the same spot meaningful after the window shrinks, and never leaves the screen', () => {
    const pos = { fx: 1, fy: 1 } // bottom-right
    const small = { width: 320, height: 500 }
    const px = toPixels(pos, small, size)
    expect(px.left + size.width).toBeLessThanOrEqual(small.width)
    expect(px.top + size.height).toBeLessThanOrEqual(small.height)
  })

  it('survives a viewport smaller than the button', () => {
    expect(toPixels({ fx: 1, fy: 1 }, { width: 20, height: 20 }, size)).toEqual({ left: LAUNCHER_MARGIN, top: LAUNCHER_MARGIN })
    expect(fromPixels(10, 10, { width: 20, height: 20 }, size)).toEqual({ fx: 0, fy: 0 })
  })
})

describe('stored position', () => {
  it('serializes and parses', () => {
    expect(parseStored(serialize({ fx: 0.123456, fy: 0.5 }))).toEqual({ fx: 0.1235, fy: 0.5 })
  })
  it('ignores nothing and garbage, so the button stays in its default corner', () => {
    for (const raw of [null, undefined, '', 'not json', '{}', '{"fx":"a","fy":1}', '{"fx":null,"fy":1}', '[1,2]', '{"fx":1}']) expect(parseStored(raw as string | null | undefined)).toBeNull()
  })
  it('clamps out-of-range values instead of trusting them', () => {
    expect(parseStored('{"fx":7,"fy":-3}')).toEqual({ fx: 1, fy: 0 })
  })
})

describe('didDrag', () => {
  it('a tiny wobble is still a click; a real move is a drag', () => {
    expect(didDrag({ x: 100, y: 100 }, { x: 102, y: 103 })).toBe(false)
    expect(didDrag({ x: 100, y: 100 }, { x: 100 + DRAG_THRESHOLD + 1, y: 100 })).toBe(true)
    expect(didDrag({ x: 0, y: 0 }, { x: 4, y: 4 })).toBe(true) // diagonal: 5.66 > 5
  })
})

describe('nudge', () => {
  it('maps arrow keys to steps and ignores everything else', () => {
    expect(nudge('ArrowLeft')).toEqual({ dx: -16, dy: 0 })
    expect(nudge('ArrowDown', 10)).toEqual({ dx: 0, dy: 10 })
    expect(nudge('Enter')).toBeNull()
  })
})
