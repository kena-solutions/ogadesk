import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ flags: {} as Record<string, string>, features: {} as Record<string, boolean> }))
vi.mock('@/lib/platform-config', () => ({ metaValue: async (k: string) => h.flags[k] }))
vi.mock('@/lib/billing/entitlements', () => ({ getEntitlements: async () => ({ planName: 'Free', limits: {}, features: h.features }) }))

import { assertCanConnectChannel, defaultChannels, saveChannels } from './access'

let picked: string[]
let numbers: number
const update = vi.fn()

const db = {
  from: (table: string) => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'is']) q[m] = () => q
    q.maybeSingle = async () => ({ data: table === 'accounts' ? { channels: picked } : null })
    q.update = (patch: unknown) => {
      update(patch)
      return { eq: async () => ({ error: null }) }
    }
    q.then = (resolve: (v: unknown) => void) => resolve(table === 'whatsapp_config' ? { count: numbers } : { data: [] })
    return q
  },
} as unknown as SupabaseClient

beforeEach(() => {
  h.flags = {}
  h.features = {}
  picked = []
  numbers = 0
  update.mockClear()
})

describe('saveChannels', () => {
  it('saves a pick of channels that can be picked', async () => {
    expect(await saveChannels(db, 'a1', ['web_chat'])).toEqual({ ok: true, channels: ['web_chat'] })
    expect(update).toHaveBeenCalledWith({ channels: ['web_chat'] })
  })

  it('refuses to remove a connected channel', async () => {
    numbers = 1
    expect(await saveChannels(db, 'a1', ['web_chat'])).toEqual({ ok: false, reason: 'connected', channel: 'whatsapp' })
    expect(update).not.toHaveBeenCalled()
  })

  it('offers email to every plan unless it is turned off', async () => {
    h.features = { channel_email: false }
    expect(await saveChannels(db, 'a1', ['email'])).toEqual({ ok: false, reason: 'unavailable', channel: 'email' })
    h.features = {}
    expect((await saveChannels(db, 'a1', ['email'])).ok).toBe(true)
  })

  it('lets a workspace keep what it already has after the platform switches it off', async () => {
    h.flags = { INTEGRATION_ENABLED_WHATSAPP: 'false' }
    expect((await saveChannels(db, 'a1', ['whatsapp', 'web_chat'])).ok).toBe(true)
  })
})

describe('connecting and defaults', () => {
  it('blocks a new connection when switched off or outside the plan', async () => {
    await expect(assertCanConnectChannel(db, 'a1', 'whatsapp')).resolves.toBeUndefined()
    h.features = { channel_whatsapp: false }
    await expect(assertCanConnectChannel(db, 'a1', 'whatsapp')).rejects.toThrow("isn't available")
  })

  it('preselects WhatsApp and website chat unless the admin chose otherwise', async () => {
    expect(await defaultChannels(db)).toEqual(['whatsapp', 'web_chat'])
    h.flags = { INTEGRATION_DEFAULT_WHATSAPP: 'false' }
    expect(await defaultChannels(db)).toEqual(['web_chat'])
  })
})
