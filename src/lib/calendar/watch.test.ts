import { describe, expect, it } from 'vitest'

import { channelToken, needsWatch, verifyChannelToken } from './watch'

const ID = '123e4567-e89b-12d3-a456-426614174000'
const NOW = Date.parse('2026-12-01T00:00:00Z')

describe('channel token', () => {
  it('round-trips and rejects tampering or another secret', async () => {
    const t = await channelToken(ID, 's1')
    expect(await verifyChannelToken(t, 's1')).toBe(ID)
    expect(await verifyChannelToken(t, 's2')).toBeNull()
    expect(await verifyChannelToken(t.slice(0, -1) + (t.endsWith('0') ? '1' : '0'), 's1')).toBeNull()
    expect(await verifyChannelToken(null, 's1')).toBeNull()
    expect(await verifyChannelToken('nope', 's1')).toBeNull()
  })
})

describe('needsWatch', () => {
  const fresh = { channel_id: 'c', resource_id: 'r', calendar_id: 'primary', expires_at: new Date(NOW + 5 * 86_400_000).toISOString() }
  it('registers when missing, on another calendar, or close to expiry', () => {
    expect(needsWatch(undefined, 'primary', NOW)).toBe(true)
    expect(needsWatch(fresh, 'team', NOW)).toBe(true)
    expect(needsWatch({ ...fresh, expires_at: new Date(NOW + 3_600_000).toISOString() }, 'primary', NOW)).toBe(true)
  })
  it('leaves a healthy channel alone', () => {
    expect(needsWatch(fresh, 'primary', NOW)).toBe(false)
  })
})
