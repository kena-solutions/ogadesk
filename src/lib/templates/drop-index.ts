// Where a block dragged in from the palette lands: before the block under the pointer, or after it when the
// pointer is past its middle.

export function dropIndex(overIndex: number, over: { top: number; height: number }, draggedCenterY: number): number {
  return overIndex + (draggedCenterY > over.top + over.height / 2 ? 1 : 0)
}
