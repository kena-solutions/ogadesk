import { beforeEach, describe, expect, it, vi } from 'vitest'

const recs = { appointments: [{ id: 'a1' }], payments: [] }

function stubFetch(connected: unknown[]) {
  const fn = vi.fn(async (url: string) => {
    if (url.includes('inbox-actions')) return { ok: true, json: async () => ({ integrations: connected }) }
    return { ok: true, json: async () => recs }
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

beforeEach(() => {
  vi.resetModules()
  vi.unstubAllGlobals()
})

describe('records cache', () => {
  it('serves a contact from memory after the first load, and refetches when forced', async () => {
    const fetchFn = stubFetch([{ id: 'i', kind: 'google_calendar', name: 'Cal' }])
    const c = await import('./records-cache')
    expect(c.peekRecords('c1')).toBeNull()
    await c.loadRecords('c1')
    expect(c.peekRecords('c1')).toEqual(recs)
    await c.loadRecords('c1')
    expect(fetchFn).toHaveBeenCalledTimes(1)
    await c.loadRecords('c1', true)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('shares one request between callers asking at the same time', async () => {
    const fetchFn = stubFetch([])
    const c = await import('./records-cache')
    await Promise.all([c.loadRecords('c1'), c.loadRecords('c1'), c.loadRecords('c1')])
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('prefetches only when an integration is connected', async () => {
    const none = stubFetch([])
    let c = await import('./records-cache')
    await c.prefetchRecords(['c1', 'c2'])
    expect(none.mock.calls.filter(([u]) => String(u).includes('contact-records'))).toHaveLength(0)

    vi.resetModules()
    const some = stubFetch([{ id: 'i', kind: 'paystack', name: 'Pay' }])
    c = await import('./records-cache')
    await c.prefetchRecords(['c1', 'c2'])
    await Promise.resolve()
    expect(some.mock.calls.filter(([u]) => String(u).includes('contact-records'))).toHaveLength(2)
  })

  it('keeps the connected list for the next panel', async () => {
    const fetchFn = stubFetch([{ id: 'i', kind: 'paystack', name: 'Pay' }])
    const c = await import('./records-cache')
    expect(c.peekConnected()).toBeNull()
    await c.loadConnected()
    await c.loadConnected()
    expect(c.peekConnected()).toHaveLength(1)
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('forgets a contact after invalidate', async () => {
    stubFetch([])
    const c = await import('./records-cache')
    await c.loadRecords('c1')
    c.invalidateRecords('c1')
    expect(c.peekRecords('c1')).toBeNull()
  })
})
