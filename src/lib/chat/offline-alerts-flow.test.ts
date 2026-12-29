import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  queue: vi.fn(async () => true),
  deliver: vi.fn(async () => ({ sentTo: 'x' })),
  data: {} as Record<string, unknown>,
  deleted: [] as string[],
  presence: [] as { user_id: string; status: string; last_seen_at: string }[],
}))
vi.mock('@/lib/email/queue', () => ({ queueChatUnseenEmail: h.queue }))
vi.mock('@/lib/templates/email-test', () => ({ deliverTemplateEmail: h.deliver }))

import { alertTeam, alertVisitor, onTeammateReply, onVisitorMessage, teamCanSee } from './offline-alerts'

/** Rows by table; `member_presence` and lists answer when awaited, single rows on maybeSingle. */
const db = {
  from: (table: string) => {
    let del = false
    let up = false
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'in', 'gte', 'lt', 'lte', 'gt', 'order', 'limit', 'update']) b[m] = () => b
    b.upsert = () => ((up = true), b)
    b.delete = () => ((del = true), b)
    b.maybeSingle = async () => ({ data: h.data[table] ?? null })
    b.then = (resolve: (v: unknown) => unknown) => {
      if (del) h.deleted.push(table)
      if (up) return resolve({ data: [{ conversation_id: 'c' }] })
      if (table === 'member_presence') return resolve({ data: h.presence })
      return resolve({ data: Array.isArray(h.data[table]) ? h.data[table] : [], error: null })
    }
    return b
  },
} as never

const fresh = () => new Date().toISOString()

beforeEach(() => {
  h.queue.mockClear(); h.deliver.mockClear(); h.deleted.length = 0
  h.presence = []
  h.data = {
    conversations: { assigned_agent_id: null, contact_id: 'ct' },
    accounts: { owner_user_id: 'owner', name: 'Acme' },
    workspace_members: [{ user_id: 'owner', account_role: 'owner' }, { user_id: 'adm', account_role: 'admin' }, { user_id: 'ag', account_role: 'agent' }],
    profiles: [{ user_id: 'owner', notification_prefs: null }, { user_id: 'adm', notification_prefs: { chat_unseen: { email: false } } }],
    contacts: { name: 'Ada', email: 'ada@x.test', phone: null, blocked_at: null },
  }
})

describe('the team side', () => {
  it('is seen when a teammate who can answer has the dashboard open', async () => {
    expect(await teamCanSee(db, 'a', 'c')).toBe(false)
    h.presence = [{ user_id: 'ag', status: 'away', last_seen_at: fresh() }]
    expect(await teamCanSee(db, 'a', 'c')).toBe(true)
  })
  it('emails the owner and admins who have not switched it off', async () => {
    expect(await alertTeam(db, { accountId: 'a', conversationId: 'c', contactId: 'ct' }, { streak: 2, count: 3, preview: 'hi' })).toBe(1)
    expect(h.queue).toHaveBeenCalledTimes(1)
    expect(h.queue).toHaveBeenCalledWith(db, 'a', 'owner', { conversationId: 'c', step: 2, contact: 'Ada', preview: 'hi', count: 3 })
  })
  it('a visitor message with nobody online starts an alert, and with someone online sends nothing', async () => {
    await onVisitorMessage(db, { accountId: 'a', conversationId: 'c', contactId: 'ct', text: 'hello?' })
    expect(h.queue).toHaveBeenCalledTimes(1)
    h.queue.mockClear()
    h.presence = [{ user_id: 'owner', status: 'online', last_seen_at: fresh() }]
    await onVisitorMessage(db, { accountId: 'a', conversationId: 'c', contactId: 'ct', text: 'hello?' })
    expect(h.queue).not.toHaveBeenCalled()
  })
})

describe('the visitor side', () => {
  it('emails the reply to the visitor with the teammate’s name', async () => {
    expect(await alertVisitor(db, { accountId: 'a', conversationId: 'c', contactId: 'ct', agentName: 'Jide' }, { streak: 1, count: 1, preview: 'On its way' })).toBe(true)
    expect(h.deliver).toHaveBeenCalledWith(db, 'a', expect.anything(), 'ada@x.test', expect.objectContaining({ keys: ['chat-visitor:c:1'], params: { business: 'Acme', lead: 'Jide replied to your chat', preview: 'On its way' } }))
  })
  it('says how many messages on a reminder', async () => {
    await alertVisitor(db, { accountId: 'a', conversationId: 'c', contactId: 'ct', agentName: 'Jide' }, { streak: 2, count: 3, preview: 'x' })
    expect(h.deliver).toHaveBeenCalledWith(db, 'a', expect.anything(), 'ada@x.test', expect.objectContaining({ params: expect.objectContaining({ lead: 'Jide sent you 3 new messages' }) }))
  })
  it('does nothing without an address, for a blocked contact, or when email cannot be sent', async () => {
    h.data.contacts = { email: null, blocked_at: null }
    expect(await alertVisitor(db, { accountId: 'a', conversationId: 'c', contactId: 'ct', agentName: null }, { streak: 1, count: 1, preview: 'x' })).toBe(false)
    h.data.contacts = { email: 'a@x.test', blocked_at: '2026-01-01' }
    expect(await alertVisitor(db, { accountId: 'a', conversationId: 'c', contactId: 'ct', agentName: null }, { streak: 1, count: 1, preview: 'x' })).toBe(false)
    h.data.contacts = { email: 'a@x.test', blocked_at: null }
    h.deliver.mockRejectedValueOnce(new Error('boom'))
    expect(await alertVisitor(db, { accountId: 'a', conversationId: 'c', contactId: 'ct', agentName: null }, { streak: 1, count: 1, preview: 'x' })).toBe(false)
  })
  it('a reply the visitor received is not emailed; one nobody received is', async () => {
    await onTeammateReply(db, { accountId: 'a', conversationId: 'c', teammateId: 'u', text: 'hi', delivered: 1 })
    expect(h.deliver).not.toHaveBeenCalled()
    await onTeammateReply(db, { accountId: 'a', conversationId: 'c', teammateId: 'u', text: 'hi', delivered: 0 })
    expect(h.deliver).toHaveBeenCalledTimes(1)
  })
})
