import { beforeAll, describe, expect, it, vi } from 'vitest'

import { isFeatureEnabled } from '@/lib/features/use-cases'
import { encrypt } from '@/lib/whatsapp/encryption'
import { META_SCOPES, listMetaPages, listMetaPermissions, metaAuthUrl } from './connect'
import { buildLinkRows, LinkError, saveLinks } from './links'

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

const app = { appId: '1', appSecret: 's' }

beforeAll(() => {
  process.env.ENCRYPTION_KEY ??= 'a'.repeat(64)
})

describe('Meta sign-in', () => {
  it('asks for the permissions when there is no configuration id', () => {
    const u = new URL(metaAuthUrl('123', 'https://x.test/cb', 'st'))
    expect(u.searchParams.get('scope')).toBe([...META_SCOPES, 'ads_management'].join(','))
    expect(u.searchParams.get('config_id')).toBeNull()
  })
  it('sends the configuration id instead of the permissions', () => {
    const u = new URL(metaAuthUrl('123', 'https://x.test/cb', 'st', '1902'))
    expect(u.searchParams.get('config_id')).toBe('1902')
    expect(u.searchParams.get('override_default_response_type')).toBe('true')
    expect(u.searchParams.get('scope')).toBeNull()
  })
  it('lists every page of Pages', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ data: [{ id: '1', name: 'One', access_token: 'p1' }], paging: { next: 'n', cursors: { after: 'c' } } }))
      .mockResolvedValueOnce(json({ data: [{ id: '2', name: 'Two' }] }))
    expect(await listMetaPages('t', f as never)).toEqual([
      { id: '1', name: 'One', accessToken: 'p1' },
      { id: '2', name: 'Two', accessToken: null },
    ])
    expect(String(f.mock.calls[1][0])).toContain('after=c')
  })
  it('keeps only granted permissions', async () => {
    const f = vi.fn().mockResolvedValue(json({ data: [{ permission: 'ads_read', status: 'granted' }, { permission: 'pages_show_list', status: 'declined' }] }))
    expect(await listMetaPermissions('t', app, f as never)).toEqual(['ads_read'])
  })
  it('reads the grants of a System-user token from debug_token', async () => {
    const f = vi.fn(async (url: string) =>
      url.includes('debug_token')
        ? json({ data: { scopes: ['pages_show_list'], granular_scopes: [{ scope: 'ads_read', target_ids: ['1'] }, { scope: 'pages_show_list' }] } })
        : json({ data: [] }),
    )
    expect(await listMetaPermissions('t', app, f as never)).toEqual(['pages_show_list', 'ads_read'])
  })
  it('still answers when one of the two lookups fails, and throws when both do', async () => {
    const f = vi.fn(async (url: string) => (url.includes('debug_token') ? json({ data: { scopes: ['ads_read'] } }) : json({ error: { message: 'no' } })))
    expect(await listMetaPermissions('t', app, f as never)).toEqual(['ads_read'])
    const down = vi.fn(async () => json({ error: { message: 'down' } }))
    await expect(listMetaPermissions('t', app, down as never)).rejects.toThrow('down')
  })
})

describe('Page → ad account pairs', () => {
  const conn = () => ({
    id: 'i',
    account_id: 'a',
    config: { accounts: [{ id: 'act_1', name: 'Naira', currency: 'NGN' }], pages: [{ id: 'p1', name: 'Store' }, { id: 'p2', name: 'Shop' }] },
    secrets: encrypt(JSON.stringify({ access_token: 't', page_tokens: { p1: 'tok1' } })),
  })
  it('builds rows with sealed Page tokens, letting Pages share an ad account', () => {
    const rows = buildLinkRows(conn(), [{ page_id: 'p1', ad_account_id: 'act_1' }, { page_id: 'p2', ad_account_id: 'act_1' }])
    expect(rows[0]).toMatchObject({ account_id: 'a', integration_id: 'i', page_name: 'Store', ad_account_name: 'Naira', currency: 'NGN' })
    expect(rows[0].page_token).not.toContain('tok1')
    expect(rows[1].page_token).toBeNull()
  })
  it('refuses a Page or account that was not shared, and the same pair twice', () => {
    expect(() => buildLinkRows(conn(), [{ page_id: 'p9', ad_account_id: 'act_1' }])).toThrow(LinkError)
    expect(() => buildLinkRows(conn(), [{ page_id: 'p1', ad_account_id: 'act_9' }])).toThrow(LinkError)
    expect(() => buildLinkRows(conn(), [{ page_id: 'p1', ad_account_id: 'act_1' }, { page_id: 'p1', ad_account_id: 'act_1' }])).toThrow(LinkError)
  })
  it('lets one Page report on several ad accounts', () => {
    const two = { ...conn(), config: { ...conn().config, accounts: [...conn().config.accounts, { id: 'act_2', name: 'Dollar', currency: 'USD' }] } }
    expect(buildLinkRows(two, [{ page_id: 'p1', ad_account_id: 'act_1' }, { page_id: 'p1', ad_account_id: 'act_2' }]).map((r) => r.ad_account_id)).toEqual(['act_1', 'act_2'])
  })
  it('removes only the unticked pair, and the spend of the account no Page uses', async () => {
    const before = [
      { page_id: 'p1', ad_account_id: 'act_1' },
      { page_id: 'p1', ad_account_id: 'act_2' },
    ]
    const deletes: { table: string; filters: Record<string, unknown> }[] = []
    const db = {
      from: (table: string) => ({
        select: () => ({ eq: () => ({ order: async () => ({ data: before }) }) }),
        upsert: async () => ({ error: null }),
        delete: () => {
          const filters: Record<string, unknown> = {}
          deletes.push({ table, filters })
          const chain = { eq: (k: string, v: unknown) => ((filters[k] = v), chain), in: (k: string, v: unknown) => ((filters[k] = v), chain), is: () => chain }
          return chain
        },
      }),
    }
    const { added } = await saveLinks(db as never, conn(), [{ page_id: 'p1', ad_account_id: 'act_1' }])
    expect(added).toEqual([])
    expect(deletes).toEqual([
      { table: 'meta_ad_links', filters: { integration_id: 'i', page_id: 'p1', ad_account_id: 'act_2' } },
      { table: 'ad_spend_daily', filters: { integration_id: 'i', ad_account_id: ['act_2'] } },
      { table: 'ad_campaigns', filters: { integration_id: 'i', ad_account_id: ['act_2'] } },
    ])
  })
})

it('Meta Ads is for sales and marketing workspaces', () => {
  expect(isFeatureEnabled('card.metaAds', ['marketing'])).toBe(true)
  expect(isFeatureEnabled('card.metaAds', ['sales'])).toBe(true)
  expect(isFeatureEnabled('card.metaAds', ['support'])).toBe(false)
})
