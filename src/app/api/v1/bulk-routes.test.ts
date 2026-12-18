import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb } from '@/test-utils/fake-db'

const h = vi.hoisted(() => ({ db: null as unknown, scopes: [] as string[] }))
vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: vi.fn(async (_req: Request, scope: string) => {
    if (!h.scopes.includes(scope)) {
      const { forbidden } = await import('@/lib/api/v1/respond')
      throw forbidden(`missing ${scope}`)
    }
    return { supabase: (h.db as { asClient(): unknown }).asClient(), accountId: 'a1', createdBy: 'u1', managedBy: null }
  }),
}))

import { DELETE as deleteOne } from './contacts/[id]/route'
import { DELETE as bulkDelete } from './contacts/bulk/route'
import { PATCH as bulkConversations } from './conversations/bulk/route'
import { DELETE as deleteLeads } from './forms/[id]/submissions/bulk/route'
import { DELETE as deleteLead, PATCH as patchLead } from './forms/[id]/submissions/[sid]/route'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [MINE, THEIRS, FORM, LEAD, OTHER_LEAD] = [id(1), id(2), id(3), id(4), id(5)]
const req = (body?: unknown) => new Request('https://x.test/api/v1/x', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })
const params = <T>(p: T) => ({ params: Promise.resolve(p) })
const rows = (table: string) => (h.db as FakeDb).rows(table)

beforeEach(() => {
  h.scopes = ['contacts:delete', 'conversations:write', 'forms:manage']
  h.db = new FakeDb({}, {
    contacts: [{ id: MINE, account_id: 'a1' }, { id: THEIRS, account_id: 'other' }],
    conversations: [{ id: MINE, account_id: 'a1', status: 'open' }, { id: THEIRS, account_id: 'other', status: 'open' }],
    forms: [{ id: FORM, account_id: 'a1', fields: [{ id: 'name', kind: 'name', label: 'Name' }], settings: {} }],
    form_submissions: [
      { id: LEAD, form_id: FORM, account_id: 'a1', outcome: 'accepted', answers: { name: { label: 'Name', value: 'Ada' } } },
      { id: OTHER_LEAD, form_id: FORM, account_id: 'other', outcome: 'accepted', answers: {} },
    ],
  })
})

describe('contact deletion', () => {
  it('needs contacts:delete, which contacts:write does not give', async () => {
    h.scopes = ['contacts:write']
    expect((await bulkDelete(req({ ids: [MINE] }))).status).toBe(403)
    expect((await deleteOne(req(), params({ id: MINE }))).status).toBe(403)
    expect(rows('contacts')).toHaveLength(2)
  })

  it('deletes only this workspace’s contacts and reports the rest', async () => {
    const res = await bulkDelete(req({ ids: [MINE, THEIRS, 'nonsense'] }))
    const { data } = await res.json()
    expect(data.summary).toEqual({ total: 3, deleted: 1, failed: 2 })
    expect(rows('contacts').map((r) => r.id)).toEqual([THEIRS])
  })

  it('refuses an empty list and more than 500 ids', async () => {
    expect((await bulkDelete(req({ ids: [] }))).status).toBe(400)
    expect((await bulkDelete(req({ ids: Array.from({ length: 501 }, (_, i) => id(i + 10)) }))).status).toBe(400)
  })

  it('answers 404 for another workspace’s contact', async () => {
    expect((await deleteOne(req(), params({ id: THEIRS }))).status).toBe(404)
  })
})

describe('bulk conversation changes', () => {
  it('closes only this workspace’s conversations', async () => {
    const { data } = await (await bulkConversations(req({ ids: [MINE, THEIRS], status: 'closed' }))).json()
    expect(data.summary).toEqual({ total: 2, updated: 1, failed: 1 })
    expect(rows('conversations').map((r) => r.status)).toEqual(['closed', 'open'])
  })

  it('rejects an unknown status', async () => {
    expect((await bulkConversations(req({ ids: [MINE], status: 'gone' }))).status).toBe(400)
  })
})

describe('leads', () => {
  it('edits answers, keeping the label, and rejects unknown fields', async () => {
    const lead = params({ id: FORM, sid: LEAD })
    expect((await patchLead(req({ answers: { nope: 'x' } }), lead)).status).toBe(400)
    const res = await patchLead(req({ answers: { name: 'Ada Obi' } }), params({ id: FORM, sid: LEAD }))
    expect(res.status).toBe(200)
    expect((await res.json()).data.answers).toEqual({ name: { label: 'Name', value: 'Ada Obi' } })
  })

  it('cannot touch another workspace’s lead', async () => {
    expect((await deleteLead(req(), params({ id: FORM, sid: OTHER_LEAD }))).status).toBe(404)
    const { data } = await (await deleteLeads(req({ ids: [LEAD, OTHER_LEAD] }), params({ id: FORM }))).json()
    expect(data.summary).toEqual({ total: 2, deleted: 1, failed: 1 })
    expect(rows('form_submissions').map((r) => r.id)).toEqual([OTHER_LEAD])
  })
})
