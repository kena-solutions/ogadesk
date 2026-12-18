import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PAYWALL_TTL_MS, TrialExpiredError, assertAccountNotPaywalled, checkAccountPaywall, invalidatePaywall } from './paywall'

const db = (result: { data?: unknown; error?: unknown } | Error) => {
  const rpc = vi.fn(async () => {
    if (result instanceof Error) throw result
    return { data: result.data ?? null, error: result.error ?? null }
  })
  return { db: { rpc } as unknown as SupabaseClient, rpc }
}

beforeEach(() => invalidatePaywall())

describe('trial paywall gate', () => {
  it('locks when the database says so, with the message', async () => {
    const f = db({ data: { locked: true, message: 'Pay up' } })
    expect(await checkAccountPaywall(f.db, 'a1')).toEqual({ locked: true, message: 'Pay up' })
    await expect(assertAccountNotPaywalled(f.db, 'a1')).rejects.toBeInstanceOf(TrialExpiredError)
  })
  it('stays open when not locked, and fails OPEN on any error', async () => {
    expect((await checkAccountPaywall(db({ data: { locked: false } }).db, 'a1')).locked).toBe(false)
    expect((await checkAccountPaywall(db({ error: { message: 'no such function' } }).db, 'a2')).locked).toBe(false)
    expect((await checkAccountPaywall(db(new Error('network')).db, 'a3')).locked).toBe(false)
    await expect(assertAccountNotPaywalled(db(new Error('network')).db, 'a4')).resolves.toBeUndefined()
  })
  it('caches for a short time, so payment lifts it within the TTL', async () => {
    const f = db({ data: { locked: true, message: 'x' } })
    let now = 1_000
    await checkAccountPaywall(f.db, 'a1', () => now)
    await checkAccountPaywall(f.db, 'a1', () => now)
    expect(f.rpc).toHaveBeenCalledTimes(1)
    now += PAYWALL_TTL_MS + 1
    await checkAccountPaywall(f.db, 'a1', () => now)
    expect(f.rpc).toHaveBeenCalledTimes(2)
  })
})
