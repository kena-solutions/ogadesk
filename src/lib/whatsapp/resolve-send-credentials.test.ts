import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/platform-config', () => ({ metaValue: async () => 'shared-token' }))
vi.mock('./encryption', () => ({ decrypt: (v: string) => `dec:${v}` }))

import { AmbiguousConnectionError, NoConnectionError, resolveSendCredentials } from './resolve-config'

type Cfg = { id: string; account_id: string; mode: string; phone_number_id: string; access_token: string | null }
const A: Cfg = { id: 'a', account_id: 'acc', mode: 'custom', phone_number_id: 'pn-a', access_token: 'ta' }
const B: Cfg = { id: 'b', account_id: 'acc', mode: 'shared', phone_number_id: 'pn-b', access_token: null }

function fakeDb(configs: Cfg[], conversation: { whatsapp_config_id: string | null } | null) {
  return {
    from(table: string) {
      let filterId: string | null = null
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (col: string, v: string) => {
          if (col === 'id') filterId = v
          return b
        },
        maybeSingle: async () => {
          if (table === 'conversations') return { data: conversation, error: null }
          return { data: configs.find((c) => c.id === filterId) ?? null, error: null }
        },
        then: (resolve: (r: unknown) => unknown) => resolve({ data: configs, error: null }),
      }
      return b
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any
}

describe('resolveSendCredentials', () => {
  it('uses an explicit number first', async () => {
    const r = await resolveSendCredentials(fakeDb([A, B], { whatsapp_config_id: 'a' }), 'acc', { configId: 'b', conversationId: 'c1' })
    expect(r.config.id).toBe('b')
    expect(r.accessToken).toBe('shared-token') // shared numbers use the platform token
  })
  it("replies from the conversation's number", async () => {
    const r = await resolveSendCredentials(fakeDb([A, B], { whatsapp_config_id: 'a' }), 'acc', { conversationId: 'c1' })
    expect(r.config.id).toBe('a')
    expect(r.accessToken).toBe('dec:ta')
    expect(r.phoneNumberId).toBe('pn-a')
  })
  it('falls back to the only number', async () => {
    const r = await resolveSendCredentials(fakeDb([A], null), 'acc', { conversationId: 'c1' })
    expect(r.config.id).toBe('a')
  })
  it('is ambiguous with several numbers and no hint', async () => {
    await expect(resolveSendCredentials(fakeDb([A, B], { whatsapp_config_id: null }), 'acc', { conversationId: 'c1' })).rejects.toBeInstanceOf(AmbiguousConnectionError)
  })
  it('errors when there is no number', async () => {
    await expect(resolveSendCredentials(fakeDb([], null), 'acc')).rejects.toBeInstanceOf(NoConnectionError)
  })
})
