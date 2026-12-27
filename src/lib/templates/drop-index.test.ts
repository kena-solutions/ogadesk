import { describe, expect, it } from 'vitest'

import { dropIndex } from './drop-index'

describe('dropIndex', () => {
  const over = { top: 100, height: 60 } // middle at 130
  it('goes before a block when the dragged item is over its upper half', () => {
    expect(dropIndex(2, over, 110)).toBe(2)
    expect(dropIndex(2, over, 130)).toBe(2)
  })
  it('goes after a block when it is over its lower half', () => {
    expect(dropIndex(2, over, 131)).toBe(3)
    expect(dropIndex(0, over, 159)).toBe(1)
  })
})
