import { describe, expect, it, vi } from 'vitest'

import { TtlCache } from './ttl-cache'

describe('TtlCache', () => {
  it('loads once per key until the entry expires', async () => {
    let t = 0
    const cache = new TtlCache<number>(1000, () => true, () => t)
    const load = vi.fn(async () => 7)
    expect(await cache.get('a', load)).toBe(7)
    expect(await cache.get('a', load)).toBe(7)
    expect(load).toHaveBeenCalledTimes(1)
    await cache.get('b', load)
    expect(load).toHaveBeenCalledTimes(2)
    t = 1001
    await cache.get('a', load)
    expect(load).toHaveBeenCalledTimes(3)
  })
  it('shares one load between callers that arrive together', async () => {
    const cache = new TtlCache<number>(1000, () => true)
    const load = vi.fn(async () => 1)
    await Promise.all([cache.get('a', load), cache.get('a', load), cache.get('a', load)])
    expect(load).toHaveBeenCalledTimes(1)
  })
  it('does not keep a failed load', async () => {
    const cache = new TtlCache<number>(1000, () => true)
    await expect(cache.get('a', async () => { throw new Error('x') })).rejects.toThrow('x')
    await new Promise((r) => setTimeout(r, 0))
    expect(await cache.get('a', async () => 2)).toBe(2)
  })
  it('can be cleared, and is bypassed when disabled', async () => {
    const on = new TtlCache<number>(1000, () => true)
    const load = vi.fn(async () => 1)
    await on.get('a', load)
    on.clear()
    await on.get('a', load)
    expect(load).toHaveBeenCalledTimes(2)
    const off = new TtlCache<number>(1000, () => false)
    await off.get('a', load)
    await off.get('a', load)
    expect(load).toHaveBeenCalledTimes(4)
  })
  it('drops the oldest entry past its size limit', async () => {
    const cache = new TtlCache<number>(1000, () => true, Date.now, 2)
    const load = vi.fn(async () => 1)
    await cache.get('a', load); await cache.get('b', load); await cache.get('c', load)
    await cache.get('a', load)
    expect(load).toHaveBeenCalledTimes(4)
  })
})
