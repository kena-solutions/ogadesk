import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const platform: Record<string, string> = {
  INTEGRATION_KEYS_META_ADS: 'both',
  META_APP_ID: '111111',
  META_APP_SECRET: 'platform-secret',
}
vi.mock('@/lib/platform-config', () => ({ metaValue: async (k: string) => platform[k] }))
vi.mock('@/lib/whatsapp/encryption', () => ({ encrypt: (s: string) => `enc:${s}`, decrypt: (s: string) => s.replace(/^enc:/, '') }))
import { resolveCredentials, saveOwnCredentials } from './credentials'

function dbWith(row: unknown) {
  return { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) }) } as unknown as SupabaseClient
}
const own = { secrets: 'enc:{"app_secret":"own-secret"}', secret_hints: {}, values: { app_id: '222222' } }

describe('resolveCredentials', () => {
  it('both: uses the workspace keys when saved, otherwise the platform keys', async () => {
    expect(await resolveCredentials(dbWith(own), 'a', 'meta_ads')).toMatchObject({ source: 'customer', values: { app_id: '222222', app_secret: 'own-secret' } })
    expect(await resolveCredentials(dbWith(null), 'a', 'meta_ads')).toMatchObject({ source: 'platform', values: { app_id: '111111', app_secret: 'platform-secret' } })
  })
  it('platform: ignores workspace keys', async () => {
    platform.INTEGRATION_KEYS_META_ADS = 'platform'
    expect(await resolveCredentials(dbWith(own), 'a', 'meta_ads')).toMatchObject({ source: 'platform' })
  })
  it('customer: never falls back to the platform keys', async () => {
    platform.INTEGRATION_KEYS_META_ADS = 'customer'
    expect(await resolveCredentials(dbWith(null), 'a', 'meta_ads')).toMatchObject({ source: null, values: null })
    expect(await resolveCredentials(dbWith(own), 'a', 'meta_ads')).toMatchObject({ source: 'customer' })
  })
  it('a half-saved set counts as none', async () => {
    platform.INTEGRATION_KEYS_META_ADS = 'customer'
    expect((await resolveCredentials(dbWith({ ...own, secrets: null }), 'a', 'meta_ads')).values).toBeNull()
  })
})

describe('saveOwnCredentials', () => {
  it('rejects a badly shaped id and an integration that cannot be overridden', async () => {
    const db = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }), upsert: async () => ({ error: null }) }) } as unknown as SupabaseClient
    expect(await saveOwnCredentials(db, 'a', 'u', 'meta_ads', { app_id: 'abc', app_secret: 'x' })).toMatch(/does not look right/)
    expect(await saveOwnCredentials(db, 'a', 'u', 'paystack', {})).toMatch(/does not take/)
    expect(await saveOwnCredentials(db, 'a', 'u', 'meta_ads', { app_id: '123456', app_secret: 's' })).toBeNull()
  })
})
