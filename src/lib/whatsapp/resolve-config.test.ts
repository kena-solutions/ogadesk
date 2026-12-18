import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/platform-config', () => ({ metaValue: async () => 'platform-token' }))

let encrypt: (s: string) => string
let resolve: typeof import('./resolve-config').resolveWhatsAppCredentialsAsync

beforeAll(async () => {
  process.env.ENCRYPTION_KEY = 'a'.repeat(64)
  encrypt = (await import('./encryption')).encrypt
  resolve = (await import('./resolve-config')).resolveWhatsAppCredentialsAsync
})

const row = { id: 'c1', account_id: 'a1', mode: 'shared' as const, signup_type: null, phone_number_id: 'p1', waba_id: 'w1', access_token: null, verify_token: null, status: 'connected' }

describe('shared connection token', () => {
  it('uses the access saved from the number\u2019s signup', async () => {
    expect((await resolve({ ...row, waba_access_token: encrypt('signup-token') })).accessToken).toBe('signup-token')
  })
  it('falls back to the platform token for numbers connected before it was saved', async () => {
    expect((await resolve({ ...row, waba_access_token: null })).accessToken).toBe('platform-token')
  })
})
