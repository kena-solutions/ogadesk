import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ limit: 3 as number | null }))
vi.mock('@/lib/billing/entitlements', () => ({
  getLimit: vi.fn(async () => ({ planName: 'Pro', limit: h.limit })),
  assertWithinLimit: vi.fn(async (_db, _a, _k, count: number) => {
    if (h.limit !== null && count >= h.limit) throw new Error('plan_limit')
  }),
}))
vi.mock('@/lib/platform-config', () => ({ metaValue: vi.fn() }))

import { addOwnDomain, checkOwnDomain, removeDomain, servingDomain, sweepDomains, type Deps, type DomainRow } from './service'
import { formAtPath, setFormAddress } from './addresses'

type Row = Record<string, unknown>

/** Just enough of the query builder for account_domains, with its unique rule for proven hostnames. */
function fakeDb() {
  const tables: Record<string, Row[]> = { account_domains: [], form_addresses: [], forms: [] }
  let n = 0
  const from = (table: string) => {
    const rows = (tables[table] ??= [])
    const filters: ((r: Row) => boolean)[] = []
    let op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select'
    let patch: Row = {}
    let max = Infinity
    const run = () => {
      if (op === 'upsert') {
        const clash = rows.find((r) => r.domain_id === patch.domain_id && r.path === patch.path && r.form_id !== patch.form_id)
        if (patch.path && clash) return { data: null, error: { code: '23505', message: 'duplicate' } }
        const mine = rows.find((r) => r.form_id === patch.form_id && r.path !== undefined)
        if (mine) Object.assign(mine, patch)
        else rows.push({ ...patch })
        return { data: [], error: null }
      }
      if (op === 'insert') {
        const row = { id: `00000000-0000-0000-0000-00000000000${++n}`, verify_token: '', verified_at: null, cf_hostname_id: null, cf_zone_id: null, details: {}, home_form_id: null, expires_at: null, created_at: String(n), ...patch }
        rows.push(row)
        return { data: [row], error: null }
      }
      const hit = rows.filter((r) => filters.every((f) => f(r))).slice(0, max)
      if (op === 'update') {
        for (const r of hit) {
          const next = { ...r, ...patch }
          if (next.verified_at && rows.some((o) => o !== r && o.verified_at && o.hostname === next.hostname)) return { data: null, error: { code: '23505', message: 'duplicate' } }
          Object.assign(r, patch)
        }
      }
      if (op === 'delete') for (const r of hit) rows.splice(rows.indexOf(r), 1)
      return { data: hit.map((r) => ({ ...r })), error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q,
      insert: (v: Row) => ((op = 'insert'), (patch = v), q),
      update: (v: Row) => ((op = 'update'), (patch = v), q),
      delete: () => ((op = 'delete'), q),
      upsert: (v: Row) => ((op = 'upsert'), (patch = v), q),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      is: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      not: (k: string) => (filters.push((r) => r[k] !== null), q),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
      lt: (k: string, v: string) => (filters.push((r) => typeof r[k] === 'string' && (r[k] as string) < v), q),
      order: () => q,
      limit: (v: number) => ((max = v), q),
      maybeSingle: async () => ((o) => ({ data: o.data?.[0] ?? null, error: o.error }))(run()),
      single: async () => ((o) => ({ data: o.data?.[0] ?? null, error: o.error }))(run()),
      then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, no),
    }
    return q
  }
  return { db: { from } as unknown as SupabaseClient, rows: tables.account_domains!, tables }
}

/** Cloudflare and public DNS. `txt` and `zoneActive` are what a test changes. */
function world() {
  const state = { txt: new Map<string, string>(), cname: new Map<string, string>(), zoneActive: false, hostActive: true, calls: [] as string[] }
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const ok = (result: unknown) => Response.json({ success: true, result })
    if (url.hostname === 'cloudflare-dns.com') {
      const name = url.searchParams.get('name')!
      const type = url.searchParams.get('type')
      const txt = type === 'TXT' ? state.txt.get(name) : undefined
      const mx = type === 'MX' && name === 'acme.com'
      if (type === 'CNAME' && state.cname.has(name)) return Response.json({ Answer: [{ name, type: 5, data: `${state.cname.get(name)}.` }] })
      return Response.json({ Answer: txt ? [{ name, type: 16, data: `"${txt}"` }] : mx ? [{ name, type: 15, data: '10 mail.host.com.' }] : [] })
    }
    state.calls.push(`${method} ${url.pathname.replace('/client/v4', '')}`)
    const active = () => (state.hostActive ? { status: 'active', ssl: { status: 'active' } } : { status: 'pending', ssl: { status: 'pending_validation' } })
    if (url.pathname.includes('custom_hostnames')) {
      if (method === 'POST') return ok({ id: `h-${JSON.parse(String(init!.body)).hostname}`, ...active() })
      if (method === 'DELETE') return ok({})
      return ok({ id: url.pathname.split('/').pop(), ...active() })
    }
    if (url.pathname.endsWith('/zones') && method === 'POST') return ok({ id: 'z1', name_servers: ['a.ns', 'b.ns'], status: 'pending' })
    if (url.pathname.includes('dns_records')) return ok({})
    return ok({ id: 'z1', name_servers: ['a.ns', 'b.ns'], status: state.zoneActive ? 'active' : 'pending' })
  }) as typeof fetch
  return { state, fetcher }
}

let now = new Date('2026-12-29T00:00:00Z')
let w: ReturnType<typeof world>
let store: ReturnType<typeof fakeDb>
const deps = (): Deps => ({
  config: { enabled: true, target: 'domains.ogadesk.com', saas: { token: 's', zoneId: 'zone' }, rootZones: { token: 'z', accountId: 'acc' } },
  fetcher: w.fetcher,
  now: () => now,
  notify: async (row, event) => void told.push(`${event} ${row.hostname}`),
})
let told: string[] = []
const prove = (row: DomainRow) => w.state.txt.set(`_ogadesk.${row.hostname}`, `ogadesk-verify=${row.verify_token}`)

beforeEach(() => {
  h.limit = 3
  now = new Date('2026-12-29T00:00:00Z')
  w = world()
  store = fakeDb()
  told = []
})

describe('own subdomain', () => {
  it('does nothing at Cloudflare until the TXT record proves it, then goes live', async () => {
    const d = await addOwnDomain(store.db, 'a1', 'forms.acme.com', deps())
    expect((await checkOwnDomain(store.db, 'a1', d.id, deps())).status).toBe('verifying')
    expect(w.state.calls).toEqual([])
    prove(d)
    expect((await checkOwnDomain(store.db, 'a1', d.id, deps())).status).toBe('active')
    expect(await servingDomain(store.db, 'forms.acme.com')).toEqual({ accountId: 'a1', domainId: d.id })
    // Checking a live domain again says nothing more.
    await checkOwnDomain(store.db, 'a1', d.id, deps())
    expect(told).toEqual(['live forms.acme.com'])
  })

  it('says what is still missing', async () => {
    const d = await addOwnDomain(store.db, 'a1', 'forms.acme.com', deps())
    const waiting = async () => (await checkOwnDomain(store.db, 'a1', d.id, deps())).details.waiting
    expect(await waiting()).toBe('txt')
    w.state.hostActive = false
    prove(d)
    expect(await waiting()).toBe('cname')
    w.state.cname.set('forms.acme.com', 'domains.ogadesk.com')
    expect(await waiting()).toBe('certificate')
    w.state.hostActive = true
    expect(await waiting()).toBeUndefined()
  })

  it('cannot be taken by another workspace once proven, and an unproven claim blocks nobody', async () => {
    await addOwnDomain(store.db, 'squatter', 'forms.acme.com', deps())
    const mine = await addOwnDomain(store.db, 'a1', 'forms.acme.com', deps())
    prove(mine)
    await checkOwnDomain(store.db, 'a1', mine.id, deps())
    await expect(addOwnDomain(store.db, 'a3', 'forms.acme.com', deps())).rejects.toMatchObject({ code: 'taken' })
    expect((await servingDomain(store.db, 'forms.acme.com'))?.accountId).toBe('a1')
  })

  it('stops at the plan limit, and a downgrade keeps the oldest serving', async () => {
    for (const host of ['one.acme.com', 'two.acme.com']) {
      const d = await addOwnDomain(store.db, 'a1', host, deps())
      prove(d)
      await checkOwnDomain(store.db, 'a1', d.id, deps())
    }
    h.limit = 1
    expect(await servingDomain(store.db, 'one.acme.com')).not.toBeNull()
    expect(await servingDomain(store.db, 'two.acme.com')).toBeNull()
    await expect(addOwnDomain(store.db, 'a1', 'three.acme.com', deps())).rejects.toThrow('plan_limit')
  })

  it('nudges once a domain has been stuck for a day, not before', async () => {
    await addOwnDomain(store.db, 'a1', 'forms.acme.com', deps())
    await sweepDomains(store.db, deps())
    expect(told).toEqual([])
    now = new Date('2026-12-30T01:00:00Z')
    await sweepDomains(store.db, deps())
    expect(told).toEqual(['waiting forms.acme.com'])
  })

  it('expires after 72 hours and can be tried again', async () => {
    const d = await addOwnDomain(store.db, 'a1', 'forms.acme.com', deps())
    now = new Date('2027-01-02T00:00:00Z')
    await sweepDomains(store.db, deps())
    expect(store.rows[0]!.status).toBe('failed')
    expect(told).toEqual(['failed forms.acme.com'])
    expect((await checkOwnDomain(store.db, 'a1', d.id, deps())).status).toBe('verifying')
  })
})

describe('root domain', () => {
  async function live() {
    const d = await addOwnDomain(store.db, 'a1', 'acme.com', deps())
    w.state.zoneActive = true
    expect((await checkOwnDomain(store.db, 'a1', d.id, deps())).status).toBe('active')
    return d
  }

  it('gets its nameservers at once, needs no TXT record, and serves www too', async () => {
    const d = await addOwnDomain(store.db, 'a1', 'acme.com', deps())
    expect(d.status).toBe('pending')
    expect(d.details.nameservers).toEqual(['a.ns', 'b.ns'])
    expect(d.details.records).toContainEqual({ type: 'MX', name: 'acme.com', content: 'mail.host.com', priority: 10 })
    expect((await checkOwnDomain(store.db, 'a1', d.id, deps())).details.waiting).toBe('nameservers')
    // Nothing is proven, and no certificate is asked for, until the nameservers move.
    expect(store.rows[0]!.verified_at).toBeNull()
    expect(w.state.calls.some((c) => c.includes('custom_hostnames'))).toBe(false)
    w.state.zoneActive = true
    expect((await checkOwnDomain(store.db, 'a1', d.id, deps())).status).toBe('active')
    expect((await servingDomain(store.db, 'www.acme.com'))?.accountId).toBe('a1')
    expect(told).toEqual(['live acme.com'])
  })

  it('says so when Cloudflare refuses the zone, and recovers once it is allowed', async () => {
    const allowed = w.fetcher
    w.fetcher = (async (input: string | URL, init?: RequestInit) =>
      String(input).endsWith('/zones') && init?.method === 'POST'
        ? Response.json({ success: false, errors: [{ code: 1, message: 'Requires permission' }] }, { status: 403 })
        : allowed(input, init)) as typeof fetch
    const d = await addOwnDomain(store.db, 'a1', 'acme.com', deps())
    expect(d.details.error).toBe('zone')
    await expect(checkOwnDomain(store.db, 'a1', d.id, deps())).rejects.toThrow('Requires permission')
    now = new Date('2026-12-30T01:00:00Z')
    await sweepDomains(store.db, deps())
    expect(told).toEqual([])
    w.fetcher = allowed
    const next = await checkOwnDomain(store.db, 'a1', d.id, deps())
    expect(next.details).toMatchObject({ nameservers: ['a.ns', 'b.ns'] })
    expect(next.details.error).toBeUndefined()
  })

  it('lets only one workspace set it up at a time', async () => {
    await addOwnDomain(store.db, 'a1', 'acme.com', deps())
    await expect(addOwnDomain(store.db, 'a2', 'acme.com', deps())).rejects.toMatchObject({ code: 'taken' })
  })

  it('never hands a zone that is already live to someone new', async () => {
    w.state.zoneActive = true
    const fetcher = w.fetcher
    w.fetcher = (async (input: string | URL, init?: RequestInit) =>
      String(input).endsWith('/zones') && init?.method === 'POST'
        ? Response.json({ success: true, result: { id: 'z1', name_servers: [], status: 'active' } })
        : fetcher(input, init)) as typeof fetch
    await expect(addOwnDomain(store.db, 'a2', 'acme.com', deps())).rejects.toMatchObject({ code: 'taken' })
    expect(store.rows).toEqual([])
  })

  it('keeps the zone when removed, blocks others and lets the owner bring it back', async () => {
    const d = await live()
    await removeDomain(store.db, 'a1', d.id, deps())
    expect(w.state.calls).not.toContain('DELETE /zones/z1')
    expect(store.rows[0]!.status).toBe('removed')
    expect(await servingDomain(store.db, 'acme.com')).toBeNull()
    await expect(addOwnDomain(store.db, 'a2', 'acme.com', deps())).rejects.toMatchObject({ code: 'taken' })
    expect((await addOwnDomain(store.db, 'a1', 'acme.com', deps())).status).toBe('pending')
  })

  it('deletes a zone that never went live', async () => {
    const d = await addOwnDomain(store.db, 'a1', 'acme.com', deps())
    await removeDomain(store.db, 'a1', d.id, deps())
    expect(w.state.calls).toContain('DELETE /zones/z1')
    expect(store.rows).toEqual([])
  })

  it('takes a deleted workspace out of Cloudflare', async () => {
    await live()
    store.rows[0]!.account_id = null
    expect((await sweepDomains(store.db, deps())).removed).toBe(1)
    expect(w.state.calls).toContain('DELETE /zones/zone/custom_hostnames/h-acme.com')
    expect(store.rows).toEqual([])
  })
})

describe('form addresses', () => {
  async function liveDomain() {
    const d = await addOwnDomain(store.db, 'a1', 'forms.acme.com', deps())
    prove(d)
    await checkOwnDomain(store.db, 'a1', d.id, deps())
    store.tables.forms!.push(
      { id: 'f1', account_id: 'a1', public_id: 'p1', kind: 'lead', archived_at: null },
      { id: 'f2', account_id: 'a1', public_id: 'p2', kind: 'lead', archived_at: null },
    )
    return d
  }

  it('gives one form per path, and serves it there', async () => {
    const d = await liveDomain()
    expect((await setFormAddress(store.db, 'a1', 'f1', d.id, '/')).path).toBe('/')
    await expect(setFormAddress(store.db, 'a1', 'f2', d.id, '/')).rejects.toMatchObject({ code: 'path_taken' })
    expect((await setFormAddress(store.db, 'a1', 'f2', d.id, 'Contact Us/')).path).toBe('/contact-us')
    expect(await formAtPath(store.db, 'a1', d.id, '/contact-us')).toBe('p2')
    expect(await formAtPath(store.db, 'a1', d.id, '/nothing')).toBeNull()
  })

  it('refuses reserved paths and another workspace', async () => {
    const d = await liveDomain()
    await expect(setFormAddress(store.db, 'a1', 'f1', d.id, '/api/x')).rejects.toMatchObject({ code: 'invalid' })
    await expect(setFormAddress(store.db, 'a2', 'f1', d.id, '/')).rejects.toMatchObject({ code: 'not_found' })
  })
})
