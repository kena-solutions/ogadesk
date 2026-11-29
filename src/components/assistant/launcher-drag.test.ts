import { describe, expect, it } from 'vitest'

import { endDrag, moveDrag, startDrag, type DragState } from './launcher-drag'
import { toPixels } from './launcher-position'

const viewport = { width: 1000, height: 800 }
const size = { width: 48, height: 48 }
// The default corner: bottom-right, 20px from each edge.
const rect = { left: 1000 - 20 - 48, top: 800 - 20 - 48 }

const down = (x: number, y: number, id = 1) => startDrag({ pointerId: id, clientX: x, clientY: y }, rect)
const move = (s: DragState, x: number, y: number, id = 1) => moveDrag(s, { pointerId: id, clientX: x, clientY: y }, viewport, size)

describe('click vs drag', () => {
  it('a plain click (no movement) is not a drag, so the chat opens', () => {
    expect(endDrag(down(950, 750)).wasDrag).toBe(false)
  })

  it('a small wobble while clicking is still a click and moves nothing', () => {
    const s = down(950, 750)
    const r = move(s, 952, 753)
    expect(r.pos).toBeNull()
    expect(endDrag(r.state).wasDrag).toBe(false)
  })

  it('a real move is a drag: it produces a position and the click after it must be swallowed', () => {
    const r = move(down(950, 750), 500, 400)
    expect(r.pos).not.toBeNull()
    expect(endDrag(r.state).wasDrag).toBe(true)
  })

  it('once it is a drag it stays one, even if the pointer comes back near the start', () => {
    const away = move(down(950, 750), 500, 400)
    const back = move(away.state, 951, 751)
    expect(back.pos).not.toBeNull()
    expect(endDrag(back.state).wasDrag).toBe(true)
  })
})

describe('where the button ends up', () => {
  it('keeps the grab point under the pointer (no jump), so dragging from the centre lands the centre there', () => {
    const grabX = rect.left + 24, grabY = rect.top + 24 // grabbed at the centre
    const r = move(down(grabX, grabY), 400, 300)
    const px = toPixels(r.pos!, viewport, size)
    expect(px.left + 24).toBeCloseTo(400, 3)
    expect(px.top + 24).toBeCloseTo(300, 3)
  })

  it('can be dragged off the Save button area to the top-left, and stops at the screen edge', () => {
    const r = move(down(rect.left + 24, rect.top + 24), -400, -400)
    expect(r.pos).toEqual({ fx: 0, fy: 0 })
    const far = move(down(rect.left + 24, rect.top + 24), 9000, 9000)
    expect(far.pos).toEqual({ fx: 1, fy: 1 })
  })

  it('works for touch and pen the same way (any pointer id), and ignores a second finger', () => {
    const s = down(950, 750, 7)
    expect(move(s, 500, 400, 7).pos).not.toBeNull()
    expect(move(s, 500, 400, 8).pos).toBeNull()
  })
})
