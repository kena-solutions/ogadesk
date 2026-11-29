// The drag itself, as plain functions: pointer down starts it, moves past a small threshold turn it into a drag, pointer up
// says whether it WAS a drag (so the click that follows must not open the chat). The component only wires DOM events to these.
import { didDrag, fromPixels, type Box, type Pos } from './launcher-position'

export interface DragState {
  pointerId: number
  startX: number
  startY: number
  /** Where inside the button the pointer grabbed it, so the button does not jump under the finger. */
  offsetX: number
  offsetY: number
  moved: boolean
}

export function startDrag(e: { pointerId: number; clientX: number; clientY: number }, rect: { left: number; top: number }): DragState {
  return { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top, moved: false }
}

/** `pos` is null until the pointer has moved far enough to count as a drag (a wobble during a click changes nothing). */
export function moveDrag(
  state: DragState,
  e: { pointerId: number; clientX: number; clientY: number },
  viewport: Box,
  size: Box,
): { state: DragState; pos: Pos | null } {
  if (e.pointerId !== state.pointerId) return { state, pos: null }
  const moved = state.moved || didDrag({ x: state.startX, y: state.startY }, { x: e.clientX, y: e.clientY })
  if (!moved) return { state, pos: null }
  return { state: { ...state, moved: true }, pos: fromPixels(e.clientX - state.offsetX, e.clientY - state.offsetY, viewport, size) }
}

export const endDrag = (state: DragState): { wasDrag: boolean } => ({ wasDrag: state.moved })
