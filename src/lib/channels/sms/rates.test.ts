import { describe, expect, it } from 'vitest'

import { rateFor, smsNumber, smsSkip, type CountryRate } from './rates'

const rates: CountryRate[] = [
  { country: 'KE', dial_code: '254', credits_per_part: 1, cost_usd_per_part: null, allowed: true },
  { country: 'US', dial_code: '1', credits_per_part: 2, cost_usd_per_part: null, allowed: false },
  { country: 'XX', dial_code: '1242', credits_per_part: 3, cost_usd_per_part: null, allowed: true },
]

describe('smsNumber', () => {
  it('accepts a number with or without + and formatting', () => {
    expect(smsNumber('+254 700 000 000')).toBe('+254700000000')
    expect(smsNumber('254700000000')).toBe('+254700000000')
    expect(smsNumber('(254) 700-000-000')).toBe('+254700000000')
  })
  it('rejects text and numbers that cannot be real', () => {
    expect(smsNumber('call me')).toBeNull()
    expect(smsNumber('123')).toBeNull()
    expect(smsNumber(null)).toBeNull()
  })
})

describe('rateFor and smsSkip', () => {
  it('uses the longest dialling code', () => {
    expect(rateFor(rates, '+12425550000')?.country).toBe('XX')
    expect(rateFor(rates, '+14155550000')?.country).toBe('US')
    expect(rateFor(rates, '+447700900000')).toBeNull()
  })
  it('skips numbers in a country that is not allowed or not listed, and invalid numbers', () => {
    expect(smsSkip('+254700000000', rates)).toBeNull()
    expect(smsSkip('+14155550000', rates)).toBe('country')
    expect(smsSkip('+447700900000', rates)).toBe('country')
    expect(smsSkip('nope', rates)).toBe('invalid_number')
  })
})
