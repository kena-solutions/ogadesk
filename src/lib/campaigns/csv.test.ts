import { describe, expect, it } from 'vitest'

import { csvCell, csvLine } from './csv'

describe('csv', () => {
  it('quotes commas, quotes and new lines', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell(null)).toBe('')
    expect(csvLine(['x', 1, 'y\nz'])).toBe('x,1,"y\nz"')
  })
  it('turns a formula into text', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(csvCell('+254700000001')).toBe("'+254700000001")
  })
})
