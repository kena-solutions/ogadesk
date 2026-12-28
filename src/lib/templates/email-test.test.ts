import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ slots: 0, outcome: { state: 'sent' } as { state: string; error?: string }, sent: [] as string[], released: 0, updates: [] as Record<string, unknown>[] }))

vi.mock('./email-templates', () => ({
  getEmailTemplate: async () => ({ id: 't', subject: 'Hi {{first_name | default: "there"}}', body: 'Hello {{first_name}}', html: '<p>Hello {{first_name}}</p>', preview_text: 'Peek <b>', mailbox_id: null, email_sender_id: null, sender_name: 'Shop' }),
}))
vi.mock('@/lib/branding', () => ({ showsBranding: async () => false }))
vi.mock('@/lib/billing/entitlements', () => ({ getEntitlements: async () => ({ limits: {}, planName: 'Free' }) }))
vi.mock('@/lib/channels/email/postshiba', () => ({ platformPostShiba: async () => ({}) }))
vi.mock('@/lib/platform-config', () => ({ metaValue: async () => 'cluster-1' }))
vi.mock('@/lib/outbound/queue', () => ({
  reserveOutbound: async () => (state.slots < 5 ? (state.slots++, { id: `row-${state.slots}` }) : { existing: { status: 'sent' } }),
  updateOutbound: async (_db: unknown, _id: string, v: Record<string, unknown>) => void state.updates.push(v),
  sendQueuedEmail: async (_c: unknown, _id: string, p: { body: string }) => (state.sent.push(p.body), state.outcome),
}))

import { sendTestEmail } from './email-test'

function db() {
  const q = (data: unknown) => {
    const o: Record<string, unknown> = { select: () => o, eq: () => o, order: () => o, limit: async () => ({ data }), maybeSingle: async () => ({ data }), then: (r: (v: unknown) => void) => r({ data }) }
    return o
  }
  return {
    from: (table: string) =>
      table === 'email_mailboxes' ? q([{ local_part: 'hello', host: 'shop.test', address: 'hello@shop.test', sender_name: null, domain: { domain: 'shop.test', sending_allowed: true } }]) : table === 'email_tenants' ? q({ postshiba_tenant_id: 'ten' }) : q({ name: 'Shop Ltd' }),
    rpc: async (fn: string) => (fn === 'release_email_send' ? (state.released++, { error: null }) : { data: 'ok', error: null }),
  } as unknown as SupabaseClient
}

beforeEach(() => Object.assign(state, { slots: 0, outcome: { state: 'sent' }, sent: [], released: 0, updates: [] }))

describe('sendTestEmail', () => {
  it('sends the designed and plain versions to the asking person, filled with sample details', async () => {
    await expect(sendTestEmail(db(), 'acc', 't', 'me@x.test')).resolves.toEqual({ sentTo: 'me@x.test' })
    const email = JSON.parse(state.sent[0]!)
    expect(email).toMatchObject({ to: ['me@x.test'], subject: '[Test] Hi Amina', text: 'Hello Amina', tenant: 'ten', from: '"Shop" <hello@shop.test>' })
    expect(email.html).toContain('<p>Hello Amina</p>')
    expect(email.html).toContain('Peek &lt;b&gt;')
  })
  it('stops after five a day', async () => {
    state.slots = 5
    await expect(sendTestEmail(db(), 'acc', 't', 'me@x.test')).rejects.toMatchObject({ code: 'limit' })
    expect(state.sent).toHaveLength(0)
  })
  it('gives the allowance back when the provider refuses', async () => {
    state.outcome = { state: 'failed', error: 'nope' }
    await expect(sendTestEmail(db(), 'acc', 't', 'me@x.test')).rejects.toMatchObject({ code: 'provider' })
    expect(state.released).toBe(1)
  })
  it('keeps the allowance when the answer was lost and it may have gone', async () => {
    state.outcome = { state: 'uncertain', error: 'timeout' }
    await expect(sendTestEmail(db(), 'acc', 't', 'me@x.test')).rejects.toMatchObject({ code: 'provider' })
    expect(state.released).toBe(0)
  })
})
