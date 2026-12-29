import { describe, expect, it } from 'vitest'

import { preferSender } from './sender-pick'

const options = [{ id: 'default' }, { id: 'other' }]

describe('preferSender', () => {
  it('takes the template sender when it can be used', () => {
    expect(preferSender(options, 'other')?.id).toBe('other')
  })

  it('falls back to the default when the chosen one is off or cannot send there', () => {
    expect(preferSender(options, 'gone')?.id).toBe('default')
    expect(preferSender(options, null)?.id).toBe('default')
  })

  it('has nothing to give without any sender', () => {
    expect(preferSender([], 'other')).toBeNull()
  })
})
