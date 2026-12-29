import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { cachedTemplates, clearTemplateLists, fetchTemplates, prefetchTemplates } from './template-lists'

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  clearTemplateLists()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('template lists', () => {
  it('remembers a list per workspace and channel, so a later visit shows it at once', async () => {
    fetchMock.mockImplementation(() => reply({ templates: [{ id: 'e1' }] }))
    expect(cachedTemplates('a', 'email')).toBeNull()
    expect(await fetchTemplates('a', 'email')).toEqual({ ok: true, rows: [{ id: 'e1' }] })
    expect(cachedTemplates('a', 'email')).toEqual([{ id: 'e1' }])
    expect(cachedTemplates('a', 'sms')).toBeNull()
    expect(cachedTemplates('b', 'email')).toBeNull()
  })
  it('a fresh copy replaces the remembered one', async () => {
    fetchMock.mockImplementationOnce(() => reply({ templates: [{ id: 'old' }] })).mockImplementationOnce(() => reply({ templates: [{ id: 'new' }] }))
    await fetchTemplates('a', 'sms')
    await fetchTemplates('a', 'sms')
    expect(cachedTemplates('a', 'sms')).toEqual([{ id: 'new' }])
  })
  it('a failed refresh keeps what was remembered and says why', async () => {
    fetchMock.mockImplementationOnce(() => reply({ templates: [{ id: 'keep' }] })).mockImplementationOnce(() => reply({ error: 'x' }, 403))
    await fetchTemplates('a', 'sms')
    expect(await fetchTemplates('a', 'sms')).toEqual({ ok: false, status: 403 })
    expect(cachedTemplates('a', 'sms')).toEqual([{ id: 'keep' }])
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    expect(await fetchTemplates('a', 'sms')).toEqual({ ok: false, status: 0 })
  })
  it('asks once while a request is already running', async () => {
    fetchMock.mockImplementation(() => reply({ templates: [] }))
    await Promise.all([fetchTemplates('a', 'email'), fetchTemplates('a', 'email')])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('prefetch starts only the channels that are on, and the two do not wait for each other', async () => {
    fetchMock.mockImplementation(() => reply({ templates: [] }))
    prefetchTemplates('a', { email: true, sms: false })
    prefetchTemplates(null, { email: true, sms: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/templates/email')
  })
})
