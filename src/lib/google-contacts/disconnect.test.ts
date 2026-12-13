import { describe, expect, it, vi } from 'vitest'

import { disconnectGoogleContacts, previewDisconnect } from './disconnect'
import type { IntegrationRow } from './sync'

vi.mock('@/lib/ai/tools/executors/google-calendar', () => ({ calendarAccessToken: vi.fn().mockResolvedValue('tok') }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => JSON.stringify({ refresh_token: 'r' }) }))

type Call = { table: string; op: string; args: unknown[] }
type Answer = { data?: unknown; count?: number | null; error?: unknown }

/** A database stand-in: every query resolves to what `answer` says; every write is recorded. */
function fakeDb(answer: (table: string, op: string) => Answer) {
  const calls: Call[] = []
  const from = (table: string) => {
    let op = 'select'
    const chain: Record<string, unknown> = {}
    const res = () => ({ data: null, error: null, count: null, ...answer(table, op) })
    for (const m of ['select', 'eq', 'in', 'order', 'limit', 'range']) chain[m] = () => chain
    for (const m of ['update', 'upsert', 'delete', 'insert']) chain[m] = (...args: unknown[]) => { op = m; calls.push({ table, op: m, args }); return chain }
    chain.maybeSingle = () => Promise.resolve(res())
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(res()).then(ok)
    return chain
  }
  return { db: { from } as never, calls }
}

const integ = { id: 'i1', account_id: 'a1', secrets: 'x', status: 'connected', config: { group: 'contactGroups/9' } } as IntegrationRow & { status: string }
const ok = (body: unknown = {}) => new Response(JSON.stringify(body), { status: 200 })
const statuses = (calls: Call[]) => calls.filter((c) => c.table === 'integrations' && c.op === 'update').map((c) => (c.args[0] as { status: string }).status)
const deleted = (calls: Call[], table: string) => calls.filter((c) => c.table === table && c.op === 'delete')

describe('previewDisconnect', () => {
  it('counts what could be deleted on each side', async () => {
    // This account's links point at two contacts, both created by the sync; 941 contacts were sent to Google.
    const { db } = fakeDb((table) => (table === 'contacts' ? { data: [{ id: 'c1' }, { id: 'c2' }] } : { data: [{ contact_id: 'c1' }, { contact_id: 'c2' }], count: 941 }))
    expect(await previewDisconnect(db, integ)).toEqual({ fromGoogle: 2, sentToGoogle: 941 })
  })
})

describe('disconnectGoogleContacts', () => {
  it('with nothing ticked only removes the connection: no contact is deleted here or in Google', async () => {
    const { db, calls } = fakeDb(() => ({ data: [] }))
    const f = vi.fn() as unknown as typeof fetch
    const r = await disconnectGoogleContacts(db, integ, { deleteOgadeskContacts: false, deleteGoogleContacts: false }, { fetch: f })
    expect(r).toEqual({ ok: true, deletedHere: 0, deletedInGoogle: 0 })
    expect(deleted(calls, 'contacts')).toHaveLength(0)
    expect(deleted(calls, 'integrations')).toHaveLength(1)
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0)
    expect(statuses(calls)).toEqual(['disabled'])
  })

  it('deletes in Google only the contacts OgaDesk sent, and the label, then the connection', async () => {
    const { db, calls } = fakeDb((table) => (table === 'google_contact_links' ? { data: [{ resource_name: 'people/a' }, { resource_name: 'people/b' }] } : { data: [] }))
    const f = vi.fn().mockResolvedValue(ok()) as unknown as typeof fetch
    const r = await disconnectGoogleContacts(db, integ, { deleteOgadeskContacts: false, deleteGoogleContacts: true }, { fetch: f })
    expect(r).toEqual({ ok: true, deletedHere: 0, deletedInGoogle: 2 })
    const sent = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => [c[0] as string, (c[1] as RequestInit).method, (c[1] as RequestInit).body])
    expect(sent[0]![0]).toContain('people:batchDeleteContacts')
    expect(JSON.parse(sent[0]![2] as string)).toEqual({ resourceNames: ['people/a', 'people/b'] })
    expect(sent[1]![0]).toContain('contactGroups/9?deleteContacts=false')
    expect(sent[1]![1]).toBe('DELETE')
    expect(deleted(calls, 'integrations')).toHaveLength(1)
  })

  it('deletes the contacts created from Google when asked, in chunks, and nothing else', async () => {
    const { db, calls } = fakeDb((table, op) => (table === 'contacts' && op === 'select' ? { data: [{ id: 'c1' }, { id: 'c2' }] } : table === 'google_contact_links' ? { data: [{ contact_id: 'c1' }, { contact_id: 'c2' }] } : { data: [] }))
    const r = await disconnectGoogleContacts(db, integ, { deleteOgadeskContacts: true, deleteGoogleContacts: false }, { fetch: vi.fn() as unknown as typeof fetch })
    expect(r).toEqual({ ok: true, deletedHere: 2, deletedInGoogle: 0 })
    expect(deleted(calls, 'contacts')).toHaveLength(1)
  })

  it('changes nothing and puts the connection back when Google refuses', async () => {
    const { db, calls } = fakeDb((table) => (table === 'google_contact_links' ? { data: [{ resource_name: 'people/a' }] } : { data: [{ id: 'c1' }] }))
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 })) as unknown as typeof fetch
    const r = await disconnectGoogleContacts(db, integ, { deleteOgadeskContacts: true, deleteGoogleContacts: true }, { fetch: f })
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('boom') })
    expect(deleted(calls, 'integrations')).toHaveLength(0)
    expect(deleted(calls, 'contacts')).toHaveLength(0)
    expect(statuses(calls)).toEqual(['disabled', 'connected'])
  })
})
