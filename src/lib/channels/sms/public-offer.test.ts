import { describe, expect, it } from 'vitest'

import { countryNames } from './public-offer'

describe('countryNames', () => {
  it('names the countries in the reader’s language', () => {
    expect(countryNames(['NG'], 'en')).toBe('Nigeria')
    expect(countryNames(['NG', 'KE'], 'en')).toBe('Nigeria and Kenya')
    expect(countryNames(['NG'], 'xx-invalid-locale-zz')).toBe('NG') // an unknown language falls back, never throws
  })
})
