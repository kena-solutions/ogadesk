import { describe, expect, it } from 'vitest'

import { defaultPlaceholder, resolvePlaceholder } from './placeholders'

describe('placeholders', () => {
  it('has defaults for the built-in fields and none for others', () => {
    expect(defaultPlaceholder('email', 'en')).toBeTruthy()
    expect(defaultPlaceholder('phone', 'en', 'NG')).toMatch(/\d/)
    expect(defaultPlaceholder('custom_field', 'en')).toBeUndefined()
  })
  it('the owner text wins, a hidden field shows nothing, the form switch turns defaults off', () => {
    expect(resolvePlaceholder({ kind: 'name', placeholder: 'Full name' }, true, 'en')).toBe('Full name')
    expect(resolvePlaceholder({ kind: 'name', placeholder: 'Full name' }, false, 'en')).toBe('Full name')
    expect(resolvePlaceholder({ kind: 'name', noPlaceholder: true, placeholder: 'x' }, true, 'en')).toBeUndefined()
    expect(resolvePlaceholder({ kind: 'name' }, false, 'en')).toBeUndefined()
    expect(resolvePlaceholder({ kind: 'name' }, true, 'en')).toBe(defaultPlaceholder('name', 'en'))
  })
})
