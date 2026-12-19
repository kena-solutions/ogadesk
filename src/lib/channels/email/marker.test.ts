import { describe, expect, it, vi } from 'vitest'

import { isOurSend, sendMarker } from './marker'

describe('send marker', () => {
  it('matches only the message it was made for', () => {
    vi.stubEnv('ENCRYPTION_KEY', 'a'.repeat(64))
    expect(isOurSend('m1', sendMarker('m1'))).toBe(true)
    expect(isOurSend('m2', sendMarker('m1'))).toBe(false)
    expect(isOurSend('m1', 'forged')).toBe(false)
    expect(isOurSend(null, null)).toBe(false)
    vi.unstubAllEnvs()
  })
})
