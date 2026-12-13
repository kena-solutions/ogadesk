import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/platform-config', () => ({ metaValue: async () => 'system-token' }))
vi.mock('./encryption', () => ({ decrypt: (v: string) => `dec:${v}` }))

import { resolveWabaCredentialsAsync, type WhatsAppConfigRow } from './resolve-config'

const base = { id: 'x', account_id: 'a', signup_type: 'new_number', phone_number_id: 'pn', waba_id: 'w', verify_token: null, status: 'connected' } as const

describe('resolveWabaCredentialsAsync', () => {
  it('uses the stored sign-up token for a shared connection', async () => {
    const c = { ...base, mode: 'shared', access_token: null, waba_access_token: 'enc' } as WhatsAppConfigRow
    expect((await resolveWabaCredentialsAsync(c)).accessToken).toBe('dec:enc')
  })
  it('falls back to the system token when none is stored', async () => {
    const c = { ...base, mode: 'shared', access_token: null, waba_access_token: null } as WhatsAppConfigRow
    expect((await resolveWabaCredentialsAsync(c)).accessToken).toBe('system-token')
  })
  it('uses the own token for a custom connection', async () => {
    const c = { ...base, mode: 'custom', access_token: 'own', waba_access_token: null } as WhatsAppConfigRow
    expect((await resolveWabaCredentialsAsync(c)).accessToken).toBe('dec:own')
  })
})
