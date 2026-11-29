import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import type { RunArgs } from '@/lib/ai/run'
import type { ToolRuntime } from '@/lib/ai/tools/types'
import { COULD_NOT_START } from './claims'
import type { ServerEvent } from './chat'

const h = vi.hoisted(() => ({
  generate: vi.fn<(args: RunArgs) => Promise<{ text: string; toolsExecuted?: number }>>(),
  history: [] as Array<{ role: string; parts: unknown[] }>,
  inserted: [] as Array<{ table: string; row: Record<string, unknown> }>,
  updated: [] as Array<{ table: string; row: Record<string, unknown> }>,
  /** Rows the fake `assistant_approvals` table returns for a list query. */
  approvals: [] as Array<Record<string, unknown>>,
  /** The one approval row a lookup by id returns. */
  approvalRow: null as Record<string, unknown> | null,
  call: (() => ({ text: '{}', isError: false, json: {} })) as (name: string, args: Record<string, unknown>) => { text: string; isError: boolean; json: unknown },
}))

vi.mock('@/lib/ai/run', () => ({ runGeneration: (_db: unknown, args: RunArgs) => h.generate(args), platformCredits: async () => ({ allowed: true, used: 0, limit: 100, remaining: 100, trial: false }) }))
vi.mock('@/lib/ai/admin-gate', () => ({ checkAiAdminGate: async () => ({ allowed: true, scope: null }) }))
vi.mock('@/lib/ai/persona', () => ({ loadPlatformPrompt: async () => ({ guardrails: null, name: 'oga', gender: null, tone: null, behaviour: null, avoid: null, never: null, greetingStyle: null, languageRule: null, maxReplyChars: null, handoffRules: null }), personaPrompt: () => ({ guardrails: '', persona: '' }) }))
vi.mock('./managed-key', () => ({ getAssistantKey: async () => ({ key: 'wacrm_live_x', scopes: ['forms:manage', 'contacts:read'] }) }))
vi.mock('./mcp-bridge', async () => {
  const actual = await vi.importActual<typeof import('./mcp-bridge')>('./mcp-bridge')
  const tool = (name: string) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })
  return {
    ...actual,
    connectWorkspaceTools: async () => ({
      tools: ['whoami', 'list_contacts', 'list_conversations', 'list_forms', 'get_form', 'update_form', 'create_form'].map(tool),
      call: async (name: string, args: Record<string, unknown>) => h.call(name, args),
      close: async () => {},
    }),
  }
})

import { decideApproval, runAssistantTurn } from './chat'

/** A chainable stand-in for the Supabase client: reads return the canned history, inserts are recorded. */
function fakeDb(): SupabaseClient {
  const node = (table: string, state: { op?: string }): unknown =>
    new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === 'then') {
          const data = table === 'assistant_messages' && state.op === 'select' ? [...h.history].reverse()
            : table === 'assistant_approvals' && state.op === 'select' ? h.approvals
              : table === 'assistant_approvals' && state.op === 'update' ? [{ id: 'claimed' }] : []
          return (resolve: (v: unknown) => void) => resolve({ data, error: null, count: 0 })
        }
        if (prop === 'single' || prop === 'maybeSingle') {
          return async () => ({ data: state.op === 'insert' ? { id: `${table}-id` } : table === 'accounts' ? { name: 'Acme', use_cases: ['sales'] } : table === 'assistant_conversations' ? { id: 'conv-1' } : table === 'assistant_approvals' ? h.approvalRow : null, error: null })
        }
        return (...args: unknown[]) => {
          if (prop === 'insert') { h.inserted.push({ table, row: args[0] as Record<string, unknown> }); return node(table, { op: 'insert' }) }
          if (prop === 'update') { h.updated.push({ table, row: args[0] as Record<string, unknown> }); return node(table, { op: 'update' }) }
          if (prop === 'select' && !state.op) return node(table, { op: 'select' })
          return node(table, state)
        }
      },
    })
  return { from: (table: string) => node(table, {}) } as unknown as SupabaseClient
}

const base = { accountId: 'a1', userId: 'u1', role: 'admin' as const, conversationId: 'conv-1', pathname: '/contacts', locale: 'en' }
const toolNames = (r?: ToolRuntime | null) => (r?.specs ?? []).map((s) => s.name)
async function run(text: string) {
  const events: ServerEvent[] = []
  await runAssistantTurn(fakeDb(), { ...base, text, emit: (e) => events.push(e) })
  return events
}

beforeEach(() => {
  h.generate.mockReset()
  h.history = []
  h.inserted = []
  h.updated = []
  h.approvals = []
  h.approvalRow = null
  h.call = () => ({ text: '{}', isError: false, json: {} })
})

describe('assistant turn: follow-ups keep their tools (the incident)', () => {
  it('"publish" on the contacts page, after a forms conversation, offers update_form, and the approval card appears', async () => {
    h.history = [
      { role: 'user', parts: [{ type: 'text', text: 'create a form called Contact form' }] },
      { role: 'assistant', parts: [{ type: 'tool', name: 'create_form', label: 'create form', ok: true, summary: '', link: '/forms/f1' }, { type: 'text', text: 'Created it as a draft.' }] },
      { role: 'user', parts: [{ type: 'text', text: 'publish' }] },
    ]
    h.generate.mockImplementation(async (args) => {
      expect(toolNames(args.tools)).toContain('update_form')
      const out = await args.tools!.execute({ id: 'c1', name: 'update_form', arguments: { form_id: 'f1', status: 'active' } })
      expect(out.pendingApproval).toBe(true)
      return { text: 'I have asked for your approval to publish it. Press Approve on the card.', toolsExecuted: 1 }
    })
    const events = await run('publish')
    expect(events.filter((e) => e.type === 'approval')).toHaveLength(1)
    expect(h.inserted.filter((i) => i.table === 'assistant_approvals')).toHaveLength(1)
    expect(h.generate).toHaveBeenCalledTimes(1)
    expect(events.at(-1)?.type).toBe('done')
  })

  it('tells the model what already happened as facts, and keeps status lines out of the assistant history', async () => {
    h.history = [
      { role: 'user', parts: [{ type: 'text', text: 'create a form' }] },
      { role: 'assistant', parts: [{ type: 'tool', name: 'create_form', label: 'Create a form', ok: true, summary: '', link: '/forms/f1' }, { type: 'text', text: 'Created.' }] },
      { role: 'user', parts: [{ type: 'text', text: 'publish' }] },
    ]
    let seen: RunArgs | null = null
    h.generate.mockImplementation(async (args) => { seen = args; return { text: 'Which form?', toolsExecuted: 0 } })
    await run('publish')
    expect(seen!.systemPrompt).toContain('What already happened earlier in this chat')
    expect(seen!.systemPrompt).toContain('Done: Create a form')
    expect(seen!.messages.map((m) => m.content).join('\n')).not.toMatch(/\(done:|waiting for approval/)
  })
})

describe('assistant turn: no claiming an action it did not take', () => {
  const claim = { text: 'Publish request sent for **Contact form** — waiting on your **Approve**.', toolsExecuted: 0 }

  it('retries with a correction, and uses the honest second reply', async () => {
    h.generate.mockResolvedValueOnce(claim).mockResolvedValueOnce({ text: 'Which form do you mean?', toolsExecuted: 0 })
    const events = await run('publish')
    expect(h.generate).toHaveBeenCalledTimes(2)
    expect(h.generate.mock.calls[1][0].systemPrompt).toContain('Correction:')
    expect(events.find((e) => e.type === 'text')).toMatchObject({ text: 'Which form do you mean?' })
  })

  it('never shows the false claim when the retry claims again; says it could not start', async () => {
    h.generate.mockResolvedValue(claim)
    const events = await run('publish')
    expect(h.generate).toHaveBeenCalledTimes(2)
    const texts = events.filter((e): e is Extract<ServerEvent, { type: 'text' }> => e.type === 'text')
    expect(texts).toHaveLength(1)
    expect(texts[0].text).toBe(COULD_NOT_START)
    expect(h.inserted.filter((i) => i.table === 'assistant_approvals')).toHaveLength(0)
  })

  it('does not retry when the model really called a tool', async () => {
    h.generate.mockResolvedValue({ text: 'The form has been created.', toolsExecuted: 1 })
    await run('create a form')
    expect(h.generate).toHaveBeenCalledTimes(1)
  })
})

describe('verification: "done" is what the workspace confirms', () => {
  it('a change that did not take effect is reported as failed, with a note the model must act on', async () => {
    h.call = (name) => (name === 'get_form' ? { text: '{}', isError: false, json: { data: { id: 'f1', name: 'Old name', status: 'draft' } } } : { text: '{"data":{"id":"f1"}}', isError: false, json: { data: { id: 'f1' } } })
    h.history = [{ role: 'user', parts: [{ type: 'text', text: 'rename the form' }] }]
    let toolContent = ''
    h.generate.mockImplementation(async (args) => {
      const out = await args.tools!.execute({ id: 'c1', name: 'update_form', arguments: { form_id: 'f1', name: 'New name' } })
      toolContent = out.content
      return { text: 'The rename did not apply.', toolsExecuted: 1 }
    })
    const events = await run('rename the form')
    expect(toolContent).toContain('VERIFICATION FAILED')
    const result = events.find((e) => e.type === 'tool_result') as Extract<ServerEvent, { type: 'tool_result' }>
    expect(result).toMatchObject({ ok: false, verified: false })
    expect(h.inserted.find((i) => i.table === 'assistant_audit')?.row.ok).toBe(true) // the call itself succeeded; the check is what failed
  })

  it('a confirmed change says so', async () => {
    h.call = (name) => (name === 'get_form' ? { text: '{}', isError: false, json: { data: { id: 'f1', name: 'New name' } } } : { text: '{}', isError: false, json: {} })
    h.history = [{ role: 'user', parts: [{ type: 'text', text: 'rename the form' }] }]
    let toolContent = ''
    h.generate.mockImplementation(async (args) => {
      toolContent = (await args.tools!.execute({ id: 'c1', name: 'update_form', arguments: { form_id: 'f1', name: 'New name' } })).content
      return { text: 'Renamed.', toolsExecuted: 1 }
    })
    const events = await run('rename the form')
    expect(toolContent).toContain('Verified by reading it back')
    expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ ok: true, verified: true })
  })
})

describe('after Approve the assistant reports back by itself', () => {
  const approved = { id: 'ap1', summary: 'Change a form: Contact form', status: 'approved', result: { text: '{}', verified: true, note: 'form read back and matches' } }
  const hist = [
    { role: 'user', parts: [{ type: 'text', text: 'create a contact form and publish it' }] },
    { role: 'assistant', parts: [{ type: 'approval', id: 'ap1', tool: 'update_form', summary: 'Change a form: Contact form' }] },
  ]

  it('starts a hidden turn with the outcome, saves no user message, and does not call a fair report a fabrication', async () => {
    h.history = hist
    h.approvals = [approved]
    let seen: RunArgs | null = null
    h.generate.mockImplementation(async (args) => { seen = args; return { text: 'Your Contact form has been published and is live. Verified.', toolsExecuted: 0 } })
    const events: ServerEvent[] = []
    await runAssistantTurn(fakeDb(), { ...base, text: '', continuation: true, emit: (e) => events.push(e) })
    expect(h.generate).toHaveBeenCalledTimes(1) // no correction retry
    expect(seen!.messages.at(-1)!.content).toContain('Approved and done: Change a form: Contact form (verified by reading it back')
    expect(h.inserted.some((i) => i.table === 'assistant_messages' && i.row.role === 'user')).toBe(false)
    expect(events.find((e) => e.type === 'text')).toMatchObject({ text: expect.stringContaining('published') })
    expect(h.updated.some((u) => u.table === 'assistant_approvals' && (u.row.result as Record<string, unknown>).reported === true)).toBe(true)
  })

  it('tells the model plainly when the approved action failed its check', async () => {
    h.history = hist
    h.approvals = [{ ...approved, status: 'failed', result: { text: '{}', verified: false, note: 'status is "draft", expected "active"' } }]
    let seen: RunArgs | null = null
    h.generate.mockImplementation(async (args) => { seen = args; return { text: 'It ran but the form is still a draft.', toolsExecuted: 0 } })
    await runAssistantTurn(fakeDb(), { ...base, text: '', continuation: true, emit: () => {} })
    expect(seen!.messages.at(-1)!.content).toContain('Approved but it failed')
  })

  it('does nothing (no model call) when everything was already reported or nothing was approved', async () => {
    h.history = hist
    h.approvals = [{ ...approved, result: { ...approved.result, reported: true } }]
    const events: ServerEvent[] = []
    await runAssistantTurn(fakeDb(), { ...base, text: '', continuation: true, emit: (e) => events.push(e) })
    expect(h.generate).not.toHaveBeenCalled()
    expect(events.map((e) => e.type)).toEqual(['done'])
  })
})

describe('decideApproval: Approve is only "Done" when it checks out', () => {
  const row = { id: 'ap1', tool: 'update_form', args: { form_id: 'f1', status: 'active' }, summary: 'Change a form', status: 'pending', conversation_id: 'conv-1' }
  const decide = () => decideApproval(fakeDb(), { id: 'ap1', userId: 'u1', accountId: 'a1', role: 'admin', approve: true })

  it('publishing that read back as active is Done and verified', async () => {
    h.approvalRow = row
    h.call = (name) => (name === 'get_form' ? { text: '{}', isError: false, json: { data: { id: 'f1', status: 'active' } } } : { text: '{}', isError: false, json: {} })
    expect(await decide()).toMatchObject({ ok: true, verified: true })
    expect(h.updated.find((u) => (u.row as { status?: string }).status === 'approved')).toBeTruthy()
  })

  it('publishing that is still a draft afterwards is reported as failed, not Done', async () => {
    h.approvalRow = row
    h.call = (name) => (name === 'get_form' ? { text: '{}', isError: false, json: { data: { id: 'f1', status: 'draft' } } } : { text: '{}', isError: false, json: {} })
    const out = await decide()
    expect(out).toMatchObject({ ok: false, verified: false })
    expect(out.message).toContain('when I checked')
    expect(h.updated.find((u) => (u.row as { status?: string }).status === 'failed')).toBeTruthy()
  })

  it('a tool error is a failure with its own message', async () => {
    h.approvalRow = row
    h.call = () => ({ text: 'wacrm API error [plan_limit]: upgrade', isError: true, json: null })
    expect(await decide()).toMatchObject({ ok: false, verified: null })
  })
})
