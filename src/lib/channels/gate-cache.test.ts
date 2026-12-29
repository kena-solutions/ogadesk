import { beforeEach, describe, expect, it, vi } from 'vitest'

import { cachedGate, clearGateCache } from './gate-cache'

beforeEach(clearGateCache)

describe('cachedGate', () => {
  it('asks once a minute and remembers the answer per key', async () => {
    const check = vi.fn(async () => true)
    expect(await cachedGate('a', check, 0)).toBe(true)
    expect(await cachedGate('a', check, 30_000)).toBe(true)
    expect(check).toHaveBeenCalledTimes(1)
    await cachedGate('b', check, 30_000)
    expect(check).toHaveBeenCalledTimes(2)
    await cachedGate('a', async () => false, 61_000)
    expect(await cachedGate('a', check, 62_000)).toBe(false)
  })
})
