import { describe, expect, it } from 'vitest'

import { sectionShown } from './settings-sections'

describe('sectionShown', () => {
  it('shows SMS only once the workspace is known to have it', () => {
    expect(sectionShown('sms', ['whatsapp'], true)).toBe(true)
    expect(sectionShown('sms', ['whatsapp'], false)).toBe(false)
    expect(sectionShown('sms', ['whatsapp'], null)).toBe(false)
    expect(sectionShown('sms', ['whatsapp'])).toBe(false)
  })
  it('keeps the other rules', () => {
    expect(sectionShown('email', ['email'], false)).toBe(true)
    expect(sectionShown('email', null, true)).toBe(false)
    expect(sectionShown('billing', null, null)).toBe(true)
  })
})
