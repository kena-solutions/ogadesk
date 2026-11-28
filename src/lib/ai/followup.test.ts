import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  loadAgentConfig: vi.fn(),
  buildConversationContext: vi.fn(),
  runGeneration: vi.fn(),
  engineSendText: vi.fn(),
  logAiReply: vi.fn(),
}))
vi.mock('./config', () => ({ loadAgentConfig: h.loadAgentConfig }))
vi.mock('./context', () => ({ buildConversationContext: h.buildConversationContext }))
vi.mock('./run', () => ({ runGeneration: h.runGeneration }))
vi.mock('./persona', () => ({ loadPlatformPrompt: async () => ({}), personaPrompt: () => ({ guardrails: '', persona: '' }) }))
vi.mock('./reply-log', () => ({ logAiReply: h.logAiReply }))
vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: h.engineSendText }))

import { runFollowups, sendFollowup, FOLLOWUP_RULE } from './followup'

type Rows = Record<string, Record<string, unknown>[]>

function fakeDb(rows: Rows, opts: { claim?: boolean; candidates?: unknown[] } = {}) {
  const updates: { table: string; patch: Record<string, unknown> }[] = []
  const db = {
    rpc: async () => ({ data: opts.candidates ?? [], error: null }),
    from: (table: string) => {
      let list = [...(rows[table] ?? [])]
      let mode: 'select' | 'update' = 'select'
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.eq = (c: string, v: unknown) => ((list = list.filter((r) => r[c] === v || !(c in r))), q)
      q.is = () => q
      q.order = () => q
      q.limit = () => q
      q.update = (patch: Record<string, unknown>) => ((mode = 'update'), updates.push({ table, patch }), q)
      q.maybeSingle = async () => ({ data: list[0] ?? null, error: null })
      q.then = (resolve: (v: unknown) => unknown) =>
        resolve({ data: mode === 'update' ? (opts.claim === false ? [] : [{ id: 'conv' }]) : list, error: null })
      return q
    },
  }
  return { db: db as never, updates }
}

// Wednesday 12:00 UTC; the customer last wrote 3 h ago.
const NOW = new Date('2026-12-02T12:00:00Z')
const CAND = { conversation_id: 'conv', account_id: 'acc', contact_id: 'ct', agent_id: 'ag' }
const world = (over: Partial<Record<string, Record<string, unknown>[]>> = {}): Rows => ({
  ai_agents: [{ id: 'ag', followup_after_hours: 2, followup_tag_id: null }],
  conversations: [{ id: 'conv', status: 'open', channel: 'whatsapp', assigned_agent_id: null, ai_autoreply_disabled: false, ai_followup_count: 0, last_inbound_at: '2026-12-02T09:00:00Z' }],
  contacts: [{ blocked_at: null, plan_archived_at: null, wa_status: 'active' }],
  accounts: [{ timezone: 'UTC', owner_user_id: 'owner' }],
  messages: [{ sender_type: 'bot', ai_generated: true }],
  contact_tags: [],
  ...over,
} as Rows)

beforeEach(() => {
  h.loadAgentConfig.mockReset().mockResolvedValue({ autoReplyEnabled: true, systemPrompt: 'Be kind', persona: null, agentName: 'Asa' })
  h.buildConversationContext.mockReset().mockResolvedValue([{ role: 'user', content: 'How much is the plan?' }, { role: 'assistant', content: 'It is on our pricing page.' }])
  h.runGeneration.mockReset().mockResolvedValue({ text: 'Still keen on the plan? Happy to help.', handoff: false })
  h.engineSendText.mockReset().mockResolvedValue({})
  h.logAiReply.mockReset()
})

const send = (rows: Rows, o: Parameters<typeof fakeDb>[1] = {}, when = NOW) => sendFollowup(fakeDb(rows, o).db, CAND, { now: () => when })

describe('sendFollowup', () => {
  it('claims the one nudge, writes it as the agent, sends it and logs it', async () => {
    const { db, updates } = fakeDb(world())
    expect(await sendFollowup(db, CAND, { now: () => NOW })).toBe('sent')
    expect(updates[0]).toMatchObject({ table: 'conversations', patch: { ai_followup_count: 1 } })
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'conv', userId: 'owner', aiGenerated: true, aiAgentId: 'ag', text: 'Still keen on the plan? Happy to help.' }))
    expect(h.logAiReply).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ outcome: 'followup', agentId: 'ag' }))
    const args = h.runGeneration.mock.calls[0][1]
    expect(args.systemPrompt).toContain(FOLLOWUP_RULE)
    expect(args.tools).toBeNull()
    expect(args.messages.at(-1).role).toBe('user')
  })

  it('does nothing outside 08:00-20:00 in the workspace time zone', async () => {
    expect(await send(world({ accounts: [{ timezone: 'UTC', owner_user_id: 'owner' }] }), {}, new Date('2026-12-02T21:00:00Z'))).toBe('skipped')
    // 12:00 UTC is 13:00 in Lagos (open), but 06:30 UTC is 07:30 there (closed).
    const lagos = world({ accounts: [{ timezone: 'Africa/Lagos', owner_user_id: 'owner' }], conversations: [{ id: 'conv', status: 'open', channel: 'whatsapp', assigned_agent_id: null, ai_autoreply_disabled: false, ai_followup_count: 0, last_inbound_at: '2026-12-02T05:00:00Z' }] })
    expect(await send(lagos, {}, new Date('2026-12-02T06:30:00Z'))).toBe('skipped')
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('does nothing once the 24 h WhatsApp window is about to close', async () => {
    const old = world({ conversations: [{ id: 'conv', status: 'open', channel: 'whatsapp', assigned_agent_id: null, ai_autoreply_disabled: false, ai_followup_count: 0, last_inbound_at: '2026-12-01T11:50:00Z' }] })
    expect(await send(old)).toBe('skipped')
    expect(h.runGeneration).not.toHaveBeenCalled()
  })

  it.each([
    ['a person has the chat', { assigned_agent_id: 'u1' }],
    ['the AI is paused', { ai_autoreply_disabled: true }],
    ['it already nudged once', { ai_followup_count: 1 }],
    ['the chat is closed', { status: 'closed' }],
    ['it is not WhatsApp', { channel: 'web_chat' }],
  ])('does nothing when %s', async (_n, patch) => {
    const rows = world({ conversations: [{ id: 'conv', status: 'open', channel: 'whatsapp', assigned_agent_id: null, ai_autoreply_disabled: false, ai_followup_count: 0, last_inbound_at: '2026-12-02T09:00:00Z', ...patch }] })
    expect(await send(rows)).toBe('skipped')
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it.each([
    ['blocked', { blocked_at: '2026-01-01', plan_archived_at: null, wa_status: 'active' }],
    ['archived by a lower plan', { blocked_at: null, plan_archived_at: '2026-01-01', wa_status: 'active' }],
    ['unreachable on WhatsApp', { blocked_at: null, plan_archived_at: null, wa_status: 'unreachable' }],
  ])('never nudges a contact who is %s', async (_n, contact) => {
    expect(await send(world({ contacts: [contact] }))).toBe('skipped')
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('only nudges chats with the agent\'s chosen tag', async () => {
    const tagged = world({ ai_agents: [{ id: 'ag', followup_after_hours: 2, followup_tag_id: 'tag1' }] })
    expect(await send(tagged)).toBe('skipped')
    expect(await send({ ...tagged, contact_tags: [{ id: 'x', contact_id: 'ct', tag_id: 'tag1' }] })).toBe('sent')
  })

  it('does not send when another run already claimed the nudge', async () => {
    expect(await send(world(), { claim: false })).toBe('skipped')
    expect(h.runGeneration).not.toHaveBeenCalled()
  })

  it('drops a nudge that states a fact nobody gave the AI, or when the customer wrote meanwhile', async () => {
    h.runGeneration.mockResolvedValue({ text: 'The plan is only $49 this week!', handoff: false })
    expect(await send(world())).toBe('skipped')
    h.runGeneration.mockResolvedValue({ text: 'Still keen?', handoff: false })
    expect(await send(world({ messages: [{ sender_type: 'customer', ai_generated: false }] }))).toBe('skipped')
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when the agent turned auto-reply off or the AI has nothing to say', async () => {
    h.loadAgentConfig.mockResolvedValue({ autoReplyEnabled: false })
    expect(await send(world())).toBe('skipped')
    h.loadAgentConfig.mockResolvedValue({ autoReplyEnabled: true, systemPrompt: null, persona: null, agentName: 'Asa' })
    h.runGeneration.mockResolvedValue({ text: '', handoff: true })
    expect(await send(world())).toBe('skipped')
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('never throws', async () => {
    h.runGeneration.mockRejectedValue(new Error('provider down'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await send(world())).toBe('skipped')
  })
})

describe('runFollowups', () => {
  it('works through the candidates and counts what was sent', async () => {
    const { db } = fakeDb(world(), { candidates: [CAND, { ...CAND, conversation_id: 'conv' }] })
    const out = await runFollowups(db, { now: () => NOW, concurrency: 1 })
    expect(out.candidates).toBe(2)
    expect(out.sent).toBe(2)
  })
})
