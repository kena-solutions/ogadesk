import { describe, expect, it, vi } from 'vitest'

import { announcementsCache } from './landing'

const item = (id: string) => [{ id }] as never

describe('announcementsCache', () => {
  it('asks once, then answers from memory', async () => {
    const load = vi.fn().mockResolvedValue(item('a'))
    const get = announcementsCache(load, () => 1000)
    const later = vi.fn()
    expect(await get(later)).toEqual(item('a'))
    expect(await get(later)).toEqual(item('a'))
    expect(load).toHaveBeenCalledTimes(1)
    expect(later).not.toHaveBeenCalled()
  })

  it('shows an old copy at once and refreshes it afterwards, once', async () => {
    let time = 0
    const load = vi.fn().mockResolvedValueOnce(item('a')).mockResolvedValueOnce(item('b'))
    const get = announcementsCache(load, () => time)
    const tasks: (() => Promise<void>)[] = []
    const later = (t: () => Promise<void>) => tasks.push(t)
    await get(later)
    time = 61_000
    expect(await get(later)).toEqual(item('a'))
    expect(await get(later)).toEqual(item('a'))
    expect(tasks).toHaveLength(1)
    await tasks[0]!()
    expect(await get(later)).toEqual(item('b'))
  })

  it('shows nothing, not an error, when the API fails', async () => {
    const load = vi.fn().mockRejectedValue(new Error('down'))
    const get = announcementsCache(load, () => 0)
    expect(await get(vi.fn())).toEqual([])
    // The next request does not wait for a second attempt.
    expect(await get(vi.fn())).toEqual([])
    expect(load).toHaveBeenCalledTimes(1)
  })
})
