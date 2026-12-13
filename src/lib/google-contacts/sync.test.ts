import { describe, expect, it, vi } from 'vitest'

import { hashMapped } from './people-api'
import { findOrCreateContact } from '@/lib/api/v1/contacts'
import { emailTagName, mappedFromContact, planPull, planPush, pullDecision, syncIntegration, type IntegrationRow, type LinkRow } from './sync'

vi.mock('@/lib/ai/tools/executors/google-calendar', () => ({ calendarAccessToken: vi.fn().mockResolvedValue('tok') }))
vi.mock('@/lib/api/v1/contacts', () => ({ resolveAuditUserId: vi.fn().mockResolvedValue('u1'), findOrCreateContact: vi.fn() }))
vi.mock('@/lib/contacts/resolve-import-tags', () => ({ resolveImportTagIds: vi.fn(async (_db: unknown, p: { tagNames: string[] }) => ({ tagIdByKey: new Map(p.tagNames.map((n) => [n.trim().toLowerCase(), `tag:${n.trim().toLowerCase()}`])), skippedNames: [] })) }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => JSON.stringify({ refresh_token: 'r' }) }))

describe('pullDecision', () => {
  const base = { googleUpdated: '2026-12-02T10:00:00Z', contactUpdated: '2026-12-01T10:00:00Z' }
  it('ignores a Google change that did not touch the synced fields', () => {
    expect(pullDecision({ linkHash: 'a', googleHash: 'a', contactHash: 'b', ...base })).toBe('skip')
  })
  it('does nothing when both sides already agree', () => {
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'b', ...base })).toBe('skip')
  })
  it('applies Google when only Google changed', () => {
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'a', ...base })).toBe('apply-google')
  })
  it('lets the most recent edit win when both changed', () => {
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'c', ...base })).toBe('apply-google')
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'c', googleUpdated: '2026-11-30T10:00:00Z', contactUpdated: '2026-12-01T10:00:00Z' })).toBe('keep-ours')
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'c', googleUpdated: null, contactUpdated: '2026-12-01T10:00:00Z' })).toBe('keep-ours')
  })
})

describe('mappedFromContact', () => {
  it('treats a name that is just the phone number as no name', () => {
    expect(mappedFromContact({ phone: '2348012345678', name: '2348012345678', email: null, company: null }).name).toBe('')
    expect(mappedFromContact({ phone: '2348012345678', name: '+234 801 234 5678', email: null, company: null }).name).toBe('')
  })
  it('keeps real names and lowercases the email', () => {
    expect(mappedFromContact({ phone: '1', name: ' Ada ', email: 'A@X.com', company: ' Acme ' })).toEqual({ name: 'Ada', phone: '1', email: 'a@x.com', company: 'Acme' })
  })
  it('gives the same fingerprint as the matching Google data, so nothing is re-sent', async () => {
    const ours = await hashMapped(mappedFromContact({ phone: '2348012345678', name: 'Ada', email: 'a@x.com', company: null }))
    const theirs = await hashMapped({ name: 'Ada', phone: '+2348012345678', email: 'a@x.com', company: '' })
    expect(ours).toBe(theirs)
  })
})

const contact = (id: string, over: Record<string, unknown> = {}) => ({ id, phone: '2348012345678', name: 'Ada', email: null, company: null, updated_at: '2026-12-01T10:00:00Z', ...over })
const link = (over: Partial<LinkRow> = {}): LinkRow => ({ id: 'l1', contact_id: 'c1', resource_name: 'people/1', etag: 'e', content_hash: 'x', synced_at: '2026-12-01T00:00:00Z', pending_delete: false, ...over })

describe('planPull', () => {
  it('creates contacts for new Google people with a phone, skips those without, and unlinks deleted ones', async () => {
    const plan = await planPull(
      [
        { resourceName: 'people/new', names: [{ displayName: 'Bola' }], phoneNumbers: [{ canonicalForm: '+2348011111111' }] },
        { resourceName: 'people/nophone', names: [{ displayName: 'Chidi' }] },
        { resourceName: 'people/gone', metadata: { deleted: true } },
      ],
      new Map([['people/gone', link({ id: 'lg', resource_name: 'people/gone' })]]),
      new Map(),
    )
    expect(plan.create.map((c) => c.person.resourceName)).toEqual(['people/new'])
    expect(plan.unlink).toEqual(['lg'])
  })
  it('applies Google when only Google changed and keeps ours when ours is newer', async () => {
    const g = { resourceName: 'people/1', names: [{ displayName: 'Ada L' }], phoneNumbers: [{ canonicalForm: '+2348012345678' }] }
    const theirs = await hashMapped({ name: 'Ada L', phone: '+2348012345678', email: '', company: '' })
    const oldHash = await hashMapped(mappedFromContact(contact('c1') as never))
    const only = await planPull([g], new Map([['people/1', link({ content_hash: oldHash })]]), new Map([['c1', contact('c1') as never]]))
    expect(only.linked[0]).toMatchObject({ apply: true, keepOurs: false, hash: theirs })
    const both = await planPull([{ ...g, metadata: { sources: [{ updateTime: '2026-11-01T00:00:00Z' }] } }], new Map([['people/1', link({ content_hash: 'older' })]]), new Map([['c1', contact('c1') as never]]))
    expect(both.linked[0]).toMatchObject({ apply: false, keepOurs: true })
  })
})

describe('planPush', () => {
  it('sends new contacts, resends changed ones and leaves unchanged ones alone', async () => {
    const same = await hashMapped(mappedFromContact(contact('c2') as never))
    const plan = await planPush(
      [contact('c1') as never, contact('c2') as never, contact('c3', { name: 'Chidi' }) as never, contact('c4', { phone: '', name: '', email: null }) as never],
      new Map([['c2', link({ contact_id: 'c2', content_hash: same })], ['c3', link({ contact_id: 'c3', content_hash: 'old' })]]),
    )
    expect(plan.create.map((x) => x.c.id)).toEqual(['c1'])
    expect(plan.update.map((x) => x.c.id)).toEqual(['c3'])
  })
})

/** A database stand-in: every query resolves to what `answer` says; every call is recorded. */
function fakeDb(answer: (table: string, op: string) => { data?: unknown; count?: number | null; error?: unknown }) {
  const calls: { table: string; op: string; args: unknown[] }[] = []
  const from = (table: string) => {
    let op = 'select'
    const chain: Record<string, unknown> = {}
    const res = () => ({ data: null, error: null, count: null, ...answer(table, op) })
    for (const m of ['select', 'eq', 'in', 'ilike', 'order', 'or', 'gt', 'limit', 'range', 'is', 'not']) chain[m] = () => chain
    for (const m of ['update', 'upsert', 'delete', 'insert']) chain[m] = (...args: unknown[]) => { op = m; calls.push({ table, op: m, args }); return chain }
    chain.maybeSingle = () => Promise.resolve(res())
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(res()).then(ok)
    return chain
  }
  return { db: { from } as never, calls }
}

const integ = (config: Record<string, unknown>): IntegrationRow => ({ id: 'i1', account_id: 'a1', secrets: 'x', config: { pull: true, push: false, tag_backfilled: true, email_tag_backfilled: true, ...config } as never })
const page = (body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch
const savedConfigs = (calls: { table: string; op: string; args: unknown[] }[]) => calls.filter((c) => c.table === 'integrations' && c.op === 'update').map((c) => (c.args[0] as { config: Record<string, unknown> }).config)

describe('syncIntegration', () => {
  it('saves where it got to after each page and stops when its time is up, leaving the rest pending', async () => {
    const { db, calls } = fakeDb(() => ({ data: [] }))
    let t = 0
    const f = page({ connections: [{ resourceName: 'people/1', names: [{ displayName: 'A' }] }], nextPageToken: 'p2', totalPeople: 500 })
    const r = await syncIntegration(db, integ({}), { fetch: f, budgetMs: 1000, now: () => (t += 600) })
    expect('error' in r).toBe(false)
    const saves = savedConfigs(calls)
    expect(saves.length).toBeGreaterThanOrEqual(2)
    expect(saves[0]).toMatchObject({ pull_page: 'p2', pull_full: true, google_total: 500, pull_done: 1 })
    expect(saves.at(-1)).toMatchObject({ pending: true, pull_page: 'p2' })
  })
  it('finishes a full read by remembering the sync token and clearing the progress', async () => {
    const { db, calls } = fakeDb(() => ({ data: [] }))
    const f = page({ connections: [], nextSyncToken: 'sync1', totalPeople: 0 })
    await syncIntegration(db, integ({}), { fetch: f })
    expect(savedConfigs(calls).at(-1)).toMatchObject({ sync_token: 'sync1', pull_full: false, pending: false })
  })
  it('tags a contact that comes in from Google with google-contact and with its Google account', async () => {
    vi.mocked(findOrCreateContact).mockResolvedValue({ id: 'c9', created: true })
    const { db, calls } = fakeDb(() => ({ data: [] }))
    const f = page({ connections: [{ resourceName: 'people/9', names: [{ displayName: 'Ife' }], phoneNumbers: [{ canonicalForm: '+2348022222222' }] }], nextSyncToken: 's' })
    await syncIntegration(db, integ({ email: 'Dataslid@Gmail.com' }), { fetch: f })
    const tagged = calls.filter((c) => c.table === 'contact_tags' && c.op === 'upsert')
    expect(tagged.map((c) => (c.args[0] as { tag_id: string; contact_id: string }[])[0])).toEqual([
      { contact_id: 'c9', tag_id: 'tag:google-contact' },
      { contact_id: 'c9', tag_id: 'tag:google:dataslid@gmail.com' },
    ])
  })
  it('records the error and keeps the cursors when Google refuses', async () => {
    const { db, calls } = fakeDb(() => ({ data: [] }))
    const f = page({ error: { message: 'People API has not been used' } })
    ;(f as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(new Response(JSON.stringify({ error: { message: 'People API has not been used' } }), { status: 403 }))
    const r = await syncIntegration(db, integ({ pull_page: 'keep' }), { fetch: f })
    expect(r).toMatchObject({ error: expect.stringContaining('People API') })
    const upd = calls.filter((c) => c.table === 'integrations').at(-1)!.args[0] as { last_error: string; config: Record<string, unknown> }
    expect(upd.last_error).toContain('People API')
    expect(upd.config.pull_page).toBe('keep')
  })
})

describe('emailTagName', () => {
  it('names a tag after the connected Google account, lowercased', () => {
    expect(emailTagName(' Dataslid@Gmail.com ')).toBe('google:dataslid@gmail.com')
  })
})
