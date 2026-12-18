import { describe, expect, it } from 'vitest'
import { isFeatureEnabled } from './use-cases'

describe('channel gating', () => {
  it('hides a channel feature from workspaces without the channel, even with no use case picked', () => {
    expect(isFeatureEnabled('nav.broadcasts', [], ['web_chat'])).toBe(false)
    expect(isFeatureEnabled('nav.broadcasts', [], ['whatsapp'])).toBe(true)
  })

  it('needs both the use case and the channel', () => {
    expect(isFeatureEnabled('nav.broadcasts', ['support'], ['whatsapp'])).toBe(false)
  })

  it('hides nothing while channels are loading', () => {
    expect(isFeatureEnabled('nav.broadcasts', ['marketing'], null)).toBe(true)
  })
})
