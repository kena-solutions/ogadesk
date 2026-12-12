import { beforeEach, describe, expect, it, vi } from 'vitest'

let storedConfigs: Record<string, unknown>[] = []
const getPhoneNumberHealth = vi.fn()

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>('@/lib/auth/account')
  return {
    ...actual,
    getCurrentAccount: vi.fn(async () => ({
      userId: 'user-1',
      accountId: 'acct-1',
      role: 'viewer',
      account: { id: 'acct-1', name: 'Acme' },
      supabase: {
        from: () => {
          const b: Record<string, unknown> = {}
          b.select = () => b
          b.eq = () => b
          b.order = async () => ({ data: storedConfigs, error: null })
          return b
        },
      },
    })),
  }
})

vi.mock('@/lib/whatsapp/resolve-config', () => ({
  resolveWhatsAppCredentialsAsync: async (c: { phone_number_id: string; access_token: string }) => ({
    phoneNumberId: c.phone_number_id,
    accessToken: `plain:${c.access_token}`,
  }),
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  getPhoneNumberHealth: (args: unknown) => getPhoneNumberHealth(args),
}))

import { GET } from './route'

beforeEach(() => {
  storedConfigs = []
  getPhoneNumberHealth.mockReset()
})

const row = (over: Record<string, unknown>) => ({
  id: 'cfg-1',
  label: null,
  verified_name: null,
  display_phone_number: null,
  phone_number_id: 'pn-1',
  access_token: 'enc',
  status: 'connected',
  ...over,
})

describe('GET /api/whatsapp/health', () => {
  it('reports no numbers when none is set up, without calling Meta', async () => {
    const res = await GET()
    expect(await res.json()).toEqual({ numbers: [] })
    expect(getPhoneNumberHealth).not.toHaveBeenCalled()
  })

  it('reports a disconnected number without calling Meta', async () => {
    storedConfigs = [row({ status: 'disconnected' })]
    const body = await (await GET()).json()
    expect(body.numbers).toHaveLength(1)
    expect(body.numbers[0]).toMatchObject({ id: 'cfg-1', state: 'disconnected', quality: 'UNKNOWN', limit: null })
    expect(getPhoneNumberHealth).not.toHaveBeenCalled()
  })

  it('returns the quality rating and messaging limit from Meta', async () => {
    storedConfigs = [row({ label: 'Sales' })]
    getPhoneNumberHealth.mockResolvedValue({
      id: 'pn-1',
      display_phone_number: '+44 7700 900123',
      quality_rating: 'GREEN',
      whatsapp_business_manager_messaging_limit: 'TIER_2K',
    })
    const res = await GET()
    expect(getPhoneNumberHealth).toHaveBeenCalledWith({ phoneNumberId: 'pn-1', accessToken: 'plain:enc' })
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=300')
    expect(await res.json()).toEqual({
      numbers: [
        {
          id: 'cfg-1',
          name: 'Sales',
          state: 'connected',
          displayPhoneNumber: '+44 7700 900123',
          quality: 'GREEN',
          limit: { kind: 'tier', perDay: 2000 },
        },
      ],
    })
  })

  it('degrades to unavailable when Meta rejects the lookup', async () => {
    storedConfigs = [row({})]
    getPhoneNumberHealth.mockRejectedValue(new Error('expired token'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET()
    expect(res.status).toBe(200)
    expect((await res.json()).numbers[0]).toMatchObject({ state: 'unavailable' })
  })

  it('reports every number, and one failing lookup does not hide the other', async () => {
    storedConfigs = [
      row({ id: 'test', phone_number_id: 'pn-test', access_token: 'a', label: 'Test Number' }),
      row({ id: 'real', phone_number_id: 'pn-real', access_token: 'b', label: 'Dataslid' }),
      row({ id: 'off', phone_number_id: 'pn-off', status: 'disconnected', label: 'Old' }),
    ]
    getPhoneNumberHealth.mockImplementation(async ({ phoneNumberId }: { phoneNumberId: string }) => {
      if (phoneNumberId === 'pn-test') throw new Error('test numbers have no health')
      return { id: phoneNumberId, display_phone_number: '+234 812 721 6323', quality_rating: 'GREEN', whatsapp_business_manager_messaging_limit: 'TIER_250' }
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { numbers } = await (await GET()).json()
    expect(numbers.map((n: { id: string; state: string }) => [n.id, n.state])).toEqual([
      ['test', 'unavailable'],
      ['real', 'connected'],
      ['off', 'disconnected'],
    ])
    expect(numbers[1]).toMatchObject({ quality: 'GREEN', limit: { kind: 'tier', perDay: 250 } })
    expect(getPhoneNumberHealth).toHaveBeenCalledTimes(2)
  })
})
