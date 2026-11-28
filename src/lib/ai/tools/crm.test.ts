import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  addTag: vi.fn(),
  ensureTicket: vi.fn(),
}))
vi.mock('@/lib/contacts/tag-events', () => ({ addContactTagAndDispatch: h.addTag }))
vi.mock('@/lib/tickets/ensure-ticket', () => ({ ensureOpenTicket: h.ensureTicket }))

import { enabledActions, loadCrmRuntime, parseActions, runCrmAction } from './crm'
import { decideToolCall } from './approval'

type Rows = Record<string, Record<string, unknown>[]>

/** In-memory stand-in for the tables the CRM actions touch: eq/in/is filters, inserts and updates recorded. */
function fakeDb(rows: Rows) {
  const inserts: { table: string; row: Record<string, unknown> }[] = []
  const updates: { table: string; patch: Record<string, unknown>; where: Record<string, unknown> }[] = []
  const db = {
    from: (table: string) => {
      let list = [...(rows[table] ?? [])]
      let mode: 'select' | 'update' | 'insert' = 'select'
      let patch: Record<string, unknown> = {}
      const where: Record<string, unknown> = {}
      const q: Record<string, unknown> = {}
      let selected = false
      q.select = () => ((selected = true), q)
      q.eq = (c: string, v: unknown) => ((where[c] = v), (list = list.filter((r) => r[c] === v)), q)
      q.in = (c: string, vs: unknown[]) => ((list = list.filter((r) => vs.includes(r[c]))), q)
      q.is = (c: string, v: unknown) => ((list = list.filter((r) => (r[c] ?? null) === v)), q)
      q.order = () => q
      q.limit = () => q
      q.insert = (row: Record<string, unknown>) => ((mode = 'insert'), inserts.push({ table, row }), q)
      q.update = (p: Record<string, unknown>) => ((mode = 'update'), (patch = p), q)
      q.maybeSingle = async () => ({ data: list[0] ?? null, error: null })
      q.single = async () => ({ data: list[0] ?? null, error: null })
      q.then = (resolve: (v: unknown) => unknown) => {
        if (mode === 'update') updates.push({ table, patch, where })
        return resolve({ data: mode === 'select' || selected ? list : null, error: null })
      }
      return q
    },
  }
  return { db: db as never, inserts, updates }
}

const T1 = '11111111-1111-1111-1111-111111111111'
const base = (over: Rows = {}): Rows => ({
  accounts: [{ id: 'acc', use_cases: [], owner_user_id: 'owner', default_currency: 'NGN' }],
  conversations: [{ id: 'conv', account_id: 'acc', contact_id: 'ct' }],
  contacts: [{ id: 'ct', account_id: 'acc', name: '+2348012345678', phone: '+2348012345678', email: null, company: null }],
  tags: [{ id: T1, account_id: 'acc', name: 'Interested' }, { id: 'tg2', account_id: 'acc', name: 'VIP' }],
  pipelines: [{ id: 'sp', account_id: 'acc', kind: 'support' }, { id: 'dp', account_id: 'acc', kind: 'sales' }],
  pipeline_stages: [{ id: 'st-s', pipeline_id: 'sp', outcome: null }, { id: 'st-d', pipeline_id: 'dp', outcome: null }],
  deals: [],
  ...over,
})

beforeEach(() => {
  h.addTag.mockReset().mockResolvedValue({ added: true, dispatched: true })
  h.ensureTicket.mockReset().mockResolvedValue({ created: true, id: 't1' })
})

describe('actions setting', () => {
  it('parses known actions and tag ids only; null means all on', () => {
    expect(parseActions(null)).toBeNull()
    expect(parseActions({})).toBeNull()
    expect(parseActions({ create_deal: { enabled: false }, tag_contact: { tag_ids: [T1, 'nope', T1] }, evil: { enabled: true } })).toEqual({
      create_deal: { enabled: false },
      tag_contact: { tag_ids: [T1] },
    })
  })

  it('is on unless switched off, and follows the workspace use cases', () => {
    expect(enabledActions(null, [])).toEqual(['tag_contact', 'save_contact_details', 'create_ticket', 'create_deal'])
    expect(enabledActions({ tag_contact: { enabled: false } }, null)).not.toContain('tag_contact')
    // A support-only workspace has no sales deals; a sales-only one has no tickets.
    expect(enabledActions(null, ['support'])).toEqual(['tag_contact', 'save_contact_details', 'create_ticket'])
    expect(enabledActions(null, ['sales'])).toEqual(['tag_contact', 'save_contact_details', 'create_deal'])
  })
})

describe('runCrmAction', () => {
  const run = (db: never, id: Parameters<typeof runCrmAction>[1]['id'], args: Record<string, unknown>, allowedTagIds?: string[] | null) =>
    runCrmAction(db, { accountId: 'acc', conversationId: 'conv', id, args, allowedTagIds })

  it('tags with an existing tag (any case) through the central writer', async () => {
    const { db } = fakeDb(base())
    const r = await run(db, 'tag_contact', { tag: ' interested ' })
    expect(r).toEqual({ text: 'Tagged the customer "Interested".', isError: false })
    expect(h.addTag).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'acc', contactId: 'ct', tagId: T1 }))
  })

  it('never invents a tag, and respects the tags an agent is limited to', async () => {
    const { db } = fakeDb(base())
    const unknown = await run(db, 'tag_contact', { tag: 'Whale' })
    expect(unknown.isError).toBe(true)
    expect(unknown.text).toContain('Interested')
    expect(h.addTag).not.toHaveBeenCalled()
    const limited = await run(db, 'tag_contact', { tag: 'VIP' }, [T1])
    expect(limited.isError).toBe(true)
    expect(h.addTag).not.toHaveBeenCalled()
  })

  it('says so when the customer already has the tag', async () => {
    h.addTag.mockResolvedValue({ added: false, dispatched: false, reason: 'duplicate' })
    const r = await run(fakeDb(base()).db, 'tag_contact', { tag: 'VIP' })
    expect(r.text).toContain('already has')
    expect(r.isError).toBe(false)
  })

  it('fills only empty contact details (a phone-number name counts as empty) and validates the email', async () => {
    const { db, updates } = fakeDb(base())
    const r = await run(db, 'save_contact_details', { name: 'Ada Obi', email: 'ADA@Example.com', company: 'Obi Ltd' })
    expect(r.isError).toBe(false)
    expect(updates[0].patch).toEqual({ name: 'Ada Obi', email: 'ada@example.com', company: 'Obi Ltd' })
    expect((await run(fakeDb(base()).db, 'save_contact_details', { email: 'not-an-email' })).isError).toBe(true)

    const known = fakeDb(base({ contacts: [{ id: 'ct', account_id: 'acc', name: 'Real Name', phone: '+234', email: 'a@b.co', company: 'X' }] }))
    const kept = await run(known.db, 'save_contact_details', { name: 'Someone Else', email: 'z@z.co' })
    expect(kept.text).toContain('Nothing changed')
    expect(known.updates).toHaveLength(0)
  })

  it('opens a ticket in the support pipeline, and a deal in the sales pipeline, once per chat', async () => {
    const ticket = await run(fakeDb(base()).db, 'create_ticket', { title: 'Late order', details: 'Order 123' })
    expect(ticket.isError).toBe(false)
    expect(h.ensureTicket).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ pipelineId: 'sp', stageId: 'st-s', userId: 'owner', title: 'Late order' }))

    const { db, inserts } = fakeDb(base())
    expect((await run(db, 'create_deal', { title: '50 chairs', value: 250000 })).text).toBe('The deal was created.')
    expect(inserts[0].row).toMatchObject({ pipeline_id: 'dp', stage_id: 'st-d', contact_id: 'ct', conversation_id: 'conv', value: 250000, currency: 'NGN', status: 'open' })
    const again = await run(fakeDb(base({ deals: [{ id: 'd1', account_id: 'acc', conversation_id: 'conv', pipeline_id: 'dp', status: 'open' }] })).db, 'create_deal', { title: 'x' })
    expect(again.text).toContain('already has an open deal')
  })
})

describe('loadCrmRuntime', () => {
  const ctx = (mode: 'auto_reply' | 'draft' | 'playground' | 'manual', actions = null as never) => ({ accountId: 'acc', conversationId: 'conv', agentId: 'ag', mode, actions })

  it('offers the on actions, with the tag names in the description, and nothing when all are off', async () => {
    const rt = await loadCrmRuntime(fakeDb(base()).db, ctx('auto_reply'))
    expect(rt?.specs.map((s) => s.name)).toEqual(['tag_customer', 'save_customer_details', 'create_ticket', 'create_deal'])
    expect(rt?.specs[0].description).toContain('Interested, VIP')
    const off = { tag_contact: { enabled: false }, save_contact_details: { enabled: false }, create_ticket: { enabled: false }, create_deal: { enabled: false } }
    expect(await loadCrmRuntime(fakeDb(base()).db, ctx('auto_reply', off as never))).toBeNull()
    // No tags to use = no tag tool.
    const noTags = await loadCrmRuntime(fakeDb(base({ tags: [] })).db, ctx('auto_reply'))
    expect(noTags?.specs.map((s) => s.name)).not.toContain('tag_customer')
  })

  it('runs tags and contact details on its own, but queues a ticket for a teammate (and never counts as a source)', async () => {
    const { db, inserts } = fakeDb(base())
    const rt = (await loadCrmRuntime(db, ctx('auto_reply')))!
    const tagged = await rt.execute({ id: '1', name: 'tag_customer', arguments: { tag: 'VIP' } })
    expect(tagged).toMatchObject({ isError: false, internal: true })
    expect(inserts.find((i) => i.row.builtin === 'tag_contact')?.row).toMatchObject({ status: 'ok', mode: 'auto_reply' })

    const ticket = await rt.execute({ id: '2', name: 'create_ticket', arguments: { title: 'Broken' } })
    expect(ticket).toMatchObject({ pendingApproval: true, internal: true })
    expect(inserts.find((i) => i.row.builtin === 'create_ticket')?.row).toMatchObject({ status: 'pending_approval', arguments: { title: 'Broken' } })
    expect(h.ensureTicket).not.toHaveBeenCalled()
  })

  it('never changes data from a draft or the playground', async () => {
    for (const mode of ['draft', 'playground'] as const) {
      const { db, inserts } = fakeDb(base())
      const rt = (await loadCrmRuntime(db, ctx(mode)))!
      const out = await rt.execute({ id: '1', name: 'tag_customer', arguments: { tag: 'VIP' } })
      expect(out.content).toMatch(/NOT run|not run/i)
      expect(h.addTag).not.toHaveBeenCalled()
      expect(inserts[0].row).toMatchObject({ status: 'proposed', builtin: 'tag_contact' })
    }
  })
})

describe('approving a built-in action', () => {
  it('runs the queued ticket when a teammate approves it', async () => {
    const { db, updates } = fakeDb({
      ...base(),
      ai_tool_calls: [{ id: 'c1', account_id: 'acc', status: 'pending_approval', expires_at: null, arguments: { title: 'Broken' }, tool_id: null, integration_id: null, tool_name: 'OgaDesk · Open a ticket', conversation_id: 'conv', builtin: 'create_ticket' }],
    })
    const out = await decideToolCall(db, { accountId: 'acc', callId: 'c1', userId: 'u1', decision: 'approve' })
    expect(out).toMatchObject({ status: 'approved', conversationId: 'conv' })
    expect(h.ensureTicket).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ title: 'Broken' }))
    expect(updates.some((u) => u.table === 'ai_tool_calls' && u.patch.status === 'approved')).toBe(true)
  })
})
