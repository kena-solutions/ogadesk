import { describe, expect, it, vi } from 'vitest'

vi.mock('./admin-client', () => ({ supabaseAdmin: () => ({}) }))

import { routeAgent, type AiAgentRow } from './agents'
import { parseRouterChoice, pickForRouter, routerCandidates, ROUTE_STALE_MS } from './router'
import type { runGeneration } from './run'
import type { AiConfig } from './types'

function agent(overrides: Partial<AiAgentRow>): AiAgentRow {
  return {
    id: 'a', name: 'Agent', is_active: true, is_default: false, model: null, system_prompt: null,
    auto_reply_enabled: true, auto_reply_max_per_conversation: null, handoff_agent_id: null,
    channels: ['whatsapp', 'web_chat'], priority: 0, knowledge_mode: 'all', created_at: '2026-11-01T00:00:00Z',
    ...overrides,
  }
}

const ROUTER = agent({ id: 'router', name: 'Front', kind: 'router', is_default: true })
const SALES = agent({ id: 'sales', name: 'Sales', priority: 5 })
const SUPPORT = agent({ id: 'support', name: 'Support' })
const ALL = [ROUTER, SALES, SUPPORT]
const workspace = { source: 'platform', model: '' } as AiConfig
const context = { tagIds: [], text: 'my order is broken', now: new Date(), timezone: 'UTC' }

/** A conversations table holding the router's earlier pick. */
function db(row: { ai_routed_agent_id: string | null; ai_routed_at: string | null } = { ai_routed_agent_id: null, ai_routed_at: null }) {
  const saved: Record<string, unknown>[] = []
  return {
    saved,
    client: {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }),
        update: (patch: Record<string, unknown>) => ({ eq: async () => (saved.push(patch), { error: null }) }),
      }),
    } as never,
  }
}
const says = (text: string) => vi.fn(async () => ({ text })) as unknown as typeof runGeneration
const args = (target: object = {}) => ({ accountId: 'acct', workspace, router: ROUTER, agents: ALL, target: { channel: 'whatsapp', context, ...target } })

describe('routeAgent with a router as the default', () => {
  it('sends a chat to the router instead of an agent that merely covers the channel', () => {
    expect(routeAgent(ALL, { channel: 'whatsapp' })).toMatchObject({ agent: { id: 'router' }, reason: 'router' })
  })
  it("lets an agent's own rules win first", () => {
    const vip = agent({ id: 'vip', routing: { keywords: ['order'] } })
    expect(routeAgent([...ALL, vip], { channel: 'whatsapp', context }).agent?.id).toBe('vip')
  })
  it("keeps a teammate's choice", () => {
    expect(routeAgent(ALL, { channel: 'whatsapp', conversationAgentId: 'support' }).agent?.id).toBe('support')
  })
  it('ignores a router that is not the default', () => {
    expect(routeAgent([{ ...ROUTER, is_default: false }, SALES], { channel: 'whatsapp' }).agent?.id).toBe('sales')
  })
})

describe('routerCandidates', () => {
  it('leaves out routers, inactive agents, other channels, unlisted agents and unmet tag rules', () => {
    const agents = [ROUTER, SALES, SUPPORT, agent({ id: 'off', is_active: false }), agent({ id: 'mail', channels: ['email'] }), agent({ id: 'vip', routing: { tags: ['t1'] } })]
    expect(routerCandidates(agents, ROUTER, { channel: 'whatsapp', context }).map((a) => a.id)).toEqual(['sales', 'support'])
    const listed = { ...ROUTER, router: { agent_ids: ['support'] } }
    expect(routerCandidates(agents, listed, { channel: 'whatsapp', context }).map((a) => a.id)).toEqual(['support'])
  })
})

describe('parseRouterChoice', () => {
  it('reads a number inside the list only', () => {
    expect(parseRouterChoice('{"agent": 2}', 2)).toBe(1)
    expect(parseRouterChoice('1', 2)).toBe(0)
    expect(parseRouterChoice('{"agent": 0}', 2)).toBeNull()
    expect(parseRouterChoice('{"agent": 3}', 2)).toBeNull()
    expect(parseRouterChoice('Sales', 2)).toBeNull()
  })
})

describe('pickForRouter', () => {
  it('asks the model and remembers the answer on the chat', async () => {
    const store = db()
    const pick = await pickForRouter(store.client, args({ conversationId: 'c1', persistRoute: true }), says('{"agent": 2}'))
    expect(pick).toMatchObject({ agent: { id: 'support' }, how: 'classified' })
    expect(store.saved[0]).toMatchObject({ ai_routed_agent_id: 'support' })
  })

  it('keeps the earlier pick without another call', async () => {
    const generate = says('{"agent": 1}')
    const store = db({ ai_routed_agent_id: 'support', ai_routed_at: new Date().toISOString() })
    const pick = await pickForRouter(store.client, args({ conversationId: 'c1' }), generate)
    expect(pick).toMatchObject({ agent: { id: 'support' }, how: 'sticky' })
    expect(generate).not.toHaveBeenCalled()
  })

  it('decides again after 24 quiet hours', async () => {
    const store = db({ ai_routed_agent_id: 'support', ai_routed_at: new Date(Date.now() - ROUTE_STALE_MS - 1000).toISOString() })
    const pick = await pickForRouter(store.client, args({ conversationId: 'c1' }), says('{"agent": 1}'))
    expect(pick).toMatchObject({ agent: { id: 'sales' }, how: 'classified' })
  })

  it('saves nothing unless asked to', async () => {
    const store = db()
    await pickForRouter(store.client, args({ conversationId: 'c1' }), says('{"agent": 1}'))
    expect(store.saved).toEqual([])
  })

  it('falls back, without remembering, on a bad answer or an error', async () => {
    const store = db()
    const router = { ...ROUTER, router: { fallback_agent_id: 'support' } }
    const fails = vi.fn(async () => {
      throw new Error('no credits')
    }) as unknown as typeof runGeneration
    for (const generate of [says('no idea'), fails]) {
      const pick = await pickForRouter(store.client, { ...args({ conversationId: 'c1', persistRoute: true }), router }, generate)
      expect(pick).toMatchObject({ agent: { id: 'support' }, how: 'fallback' })
    }
    expect(store.saved).toEqual([])
  })

  it('skips the call when only one agent can take the chat, and picks nobody when none can', async () => {
    const generate = says('{"agent": 1}')
    expect((await pickForRouter(db().client, { ...args(), agents: [ROUTER, SALES] }, generate))?.how).toBe('only')
    expect(await pickForRouter(db().client, { ...args(), agents: [ROUTER] }, generate)).toBeNull()
    expect(generate).not.toHaveBeenCalled()
  })
})
