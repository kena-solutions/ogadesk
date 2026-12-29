import { describe, expect, it } from 'vitest'

import { Variable } from './variable-node'

describe('variable chip node', () => {
  it('is a draggable atom, so a chip can be moved inside the text', () => {
    expect(Variable.config.atom).toBe(true)
    expect(Variable.config.draggable).toBe(true)
  })
})
