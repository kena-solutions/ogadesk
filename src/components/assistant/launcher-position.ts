// Where the floating assistant button sits once the person has dragged it. Pure, no DOM, so it is easy to test.
//
// The position is kept as FRACTIONS of the free space (0 = left/top edge, 1 = right/bottom edge) rather than pixels, so it
// means the same thing after a window resize or on another screen, and it is clamped again whenever the viewport changes.

export interface Pos { fx: number; fy: number }
export interface Box { width: number; height: number }

export const LAUNCHER_MARGIN = 8
export const DRAG_THRESHOLD = 5
export const NUDGE_STEP = 16

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** Top-left pixel position for a fractional position, with the whole button kept on screen. */
export function toPixels(pos: Pos, viewport: Box, size: Box, margin = LAUNCHER_MARGIN): { left: number; top: number } {
  const freeW = Math.max(0, viewport.width - size.width - margin * 2)
  const freeH = Math.max(0, viewport.height - size.height - margin * 2)
  return { left: margin + clamp01(pos.fx) * freeW, top: margin + clamp01(pos.fy) * freeH }
}

/** The fractional position for a top-left pixel position (what the pointer or a nudge produced), clamped to the screen. */
export function fromPixels(left: number, top: number, viewport: Box, size: Box, margin = LAUNCHER_MARGIN): Pos {
  const freeW = viewport.width - size.width - margin * 2
  const freeH = viewport.height - size.height - margin * 2
  return {
    fx: freeW > 0 ? clamp01((left - margin) / freeW) : 0,
    fy: freeH > 0 ? clamp01((top - margin) / freeH) : 0,
  }
}

export const serialize = (pos: Pos): string => JSON.stringify({ fx: Math.round(pos.fx * 1e4) / 1e4, fy: Math.round(pos.fy * 1e4) / 1e4 })

/** What was saved earlier, or null for nothing / garbage (the button then stays at its default corner). */
export function parseStored(raw: string | null | undefined): Pos | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as { fx?: unknown; fy?: unknown }
    if (typeof v?.fx !== 'number' || typeof v?.fy !== 'number' || !Number.isFinite(v.fx) || !Number.isFinite(v.fy)) return null
    return { fx: clamp01(v.fx), fy: clamp01(v.fy) }
  } catch {
    return null
  }
}

/** True once the pointer has moved far enough from where it went down to count as a drag, not a click. */
export function didDrag(start: { x: number; y: number }, now: { x: number; y: number }, threshold = DRAG_THRESHOLD): boolean {
  return Math.hypot(now.x - start.x, now.y - start.y) > threshold
}

/** Arrow keys (with Shift) move the button by a step; any other key returns null. */
export function nudge(key: string, step = NUDGE_STEP): { dx: number; dy: number } | null {
  switch (key) {
    case 'ArrowLeft': return { dx: -step, dy: 0 }
    case 'ArrowRight': return { dx: step, dy: 0 }
    case 'ArrowUp': return { dx: 0, dy: -step }
    case 'ArrowDown': return { dx: 0, dy: step }
    default: return null
  }
}
