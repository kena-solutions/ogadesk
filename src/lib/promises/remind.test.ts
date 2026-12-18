import { describe, expect, it } from 'vitest'

import { pickRecipient } from './remind'

describe('pickRecipient', () => {
  it('prefers the assigned agent, then the owner', () => {
    expect(pickRecipient('agent', 'owner')).toBe('agent')
    expect(pickRecipient(null, 'owner')).toBe('owner')
    expect(pickRecipient(null, null)).toBeNull()
  })
})
