import { describe, expect, it } from 'vitest'
import { stripLeadingZeros } from './input'

describe('stripLeadingZeros', () => {
  it('drops the extra zeros', () => {
    expect(stripLeadingZeros('022')).toBe('22')
    expect(stripLeadingZeros('0007')).toBe('7')
    expect(stripLeadingZeros('-007')).toBe('-7')
    expect(stripLeadingZeros('00.5')).toBe('0.5')
  })
  it('keeps real values', () => {
    for (const v of ['', '0', '10', '0.5', '-1', '100']) expect(stripLeadingZeros(v)).toBe(v)
  })
})
