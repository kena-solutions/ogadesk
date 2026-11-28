import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { ASSISTANT_NAME_TTL_MS, FALLBACK_ASSISTANT_NAME, getAssistantName, invalidateAssistantName } from './assistant-name'

const db = (rpc: () => unknown) => (() => ({ rpc }) as unknown as SupabaseClient)

describe('getAssistantName', () => {
  beforeEach(() => {
    invalidateAssistantName()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('returns the admin-set name, trimmed, and caches it for the TTL', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: '  oga  ', error: null })
    let t = 1000
    expect(await getAssistantName(db(rpc), () => t)).toBe('oga')
    expect(await getAssistantName(db(rpc), () => t + 5)).toBe('oga')
    expect(rpc).toHaveBeenCalledTimes(1)
    t += ASSISTANT_NAME_TTL_MS + 1
    await getAssistantName(db(rpc), () => t)
    expect(rpc).toHaveBeenCalledTimes(2)
  })

  it('picks up a renamed assistant after the TTL', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: 'oga', error: null }).mockResolvedValueOnce({ data: 'Ada', error: null })
    let t = 0
    expect(await getAssistantName(db(rpc), () => t)).toBe('oga')
    t += ASSISTANT_NAME_TTL_MS + 1
    expect(await getAssistantName(db(rpc), () => t)).toBe('Ada')
  })

  it('shares one request between concurrent callers', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'oga', error: null })
    const names = await Promise.all([getAssistantName(db(rpc)), getAssistantName(db(rpc)), getAssistantName(db(rpc))])
    expect(names).toEqual(['oga', 'oga', 'oga'])
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('falls back when no name is set or the lookup fails, and keeps the last good name through an error', async () => {
    expect(await getAssistantName(db(vi.fn().mockResolvedValue({ data: null, error: null })))).toBe(FALLBACK_ASSISTANT_NAME)
    invalidateAssistantName()
    expect(await getAssistantName(db(vi.fn().mockRejectedValue(new Error('down'))))).toBe(FALLBACK_ASSISTANT_NAME)

    invalidateAssistantName()
    let t = 0
    await getAssistantName(db(vi.fn().mockResolvedValue({ data: 'oga', error: null })), () => t)
    t += ASSISTANT_NAME_TTL_MS + 1
    expect(await getAssistantName(db(vi.fn().mockResolvedValue({ data: null, error: { message: 'boom' } })), () => t)).toBe('oga')
  })
})
