import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

const queued = vi.hoisted(() => vi.fn().mockResolvedValue(1))
vi.mock('@/lib/email/queue', () => ({ queueEmailMailboxReadyEmails: queued, queueEmailDomainReadyEmails: vi.fn() }))

import { emailLimit, reached } from './limits'
import { mxIsOurs, verifyEmailMailbox } from './mailboxes'
import type { PostShibaClient } from './postshiba'
import { smtpAllowed } from './smtp'
import { recordsPublished, zoneFile } from './zone'

const dns = (answers: { type: number; data?: string }[]) => (async () => new Response(JSON.stringify({ Answer: answers }))) as unknown as typeof fetch

describe('MX records in the DNS file', () => {
  it('writes the priority and a trailing dot', () => {
    expect(zoneFile([{ type: 'MX', name: 'mail.acme.com', value: 'inbound.postshiba.com', priority: 10 }], 'acme.com')).toContain('mail.acme.com. 3600 IN MX 10 inbound.postshiba.com.')
  })
})

describe('recordsPublished', () => {
  const records = [{ type: 'CNAME' as const, name: 'k1._domainkey.mail.acme.com', value: 'x.postshiba.com' }]
  it('is true once any record answers, false while none do', async () => {
    expect(await recordsPublished(records, 'acme.com', dns([{ type: 5 }]))).toBe(true)
    expect(await recordsPublished(records, 'acme.com', dns([]))).toBe(false)
  })
  it('never blocks a check when the lookup itself fails', async () => {
    expect(await recordsPublished(records, 'acme.com', (async () => { throw new Error('down') }) as unknown as typeof fetch)).toBe(true)
  })
})

describe('mxIsOurs', () => {
  it('is true only for PostShiba', async () => {
    expect(await mxIsOurs('mail.acme.com', dns([{ type: 15, data: '10 inbound.postshiba.com.' }]))).toBe(true)
    expect(await mxIsOurs('mail.acme.com', dns([{ type: 15, data: '1 smtp.google.com.' }]))).toBe(false)
    expect(await mxIsOurs('mail.acme.com', dns([]))).toBe(false)
  })
})

describe('plan limits', () => {
  const db = (limits: Record<string, unknown>) => ({
    from: (table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === 'plans' ? { name: 'P', limits, features: {} } : { plan_id: 'p', status: 'active' } }) }) }),
    }),
  }) as unknown as SupabaseClient
  it('uses the plan, no limit for null, the old cap when unset', async () => {
    expect(await emailLimit(db({ email_domains: 2 }), 'a', 'email_domains', 5)).toBe(2)
    expect(await emailLimit(db({ email_domains: null }), 'a', 'email_domains', 5)).toBeNull()
    expect(await emailLimit(db({}), 'a', 'email_domains', 5)).toBe(5)
  })
  it('is reached at the limit', () => {
    expect(reached(2, 2)).toBe(true)
    expect(reached(1, 2)).toBe(false)
    expect(reached(999, null)).toBe(false)
  })
})

describe('smtpAllowed', () => {
  const id = '11111111-1111-1111-1111-111111111111'
  it('on is everyone, a list is only those workspaces, anything else nobody', () => {
    expect(smtpAllowed('on', id)).toBe(true)
    expect(smtpAllowed(`22222222-2222-2222-2222-222222222222, ${id.toUpperCase()}`, id)).toBe(true)
    expect(smtpAllowed('22222222-2222-2222-2222-222222222222', id)).toBe(false)
    expect(smtpAllowed('off', id)).toBe(false)
    expect(smtpAllowed(null, id)).toBe(false)
  })
})

describe('verifyEmailMailbox', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'm1', domain_id: 'd1', address: 'issues@mail.acme.com', host: 'mail.acme.com', mx_target: 'inbound.postshiba.com', mx_status: 'pending',
    postshiba_inbox_id: 'ib1', verified_at: null, updated_at: new Date(Date.now() - 3_600_000).toISOString(), ...over,
  })
  const fake = (stored: unknown) => {
    const updates: Record<string, unknown>[] = []
    const q: Record<string, unknown> = {}
    Object.assign(q, { select: () => q, eq: () => q, maybeSingle: async () => ({ data: stored }), update: (p: Record<string, unknown>) => (updates.push(p), q), then: (r: (v: unknown) => void) => r({ error: null }) })
    return { db: { from: () => q } as unknown as SupabaseClient, updates }
  }
  const client = (status: string) => ({ verifyInbox: vi.fn().mockResolvedValue({ id: 'ib1', mx_status: status }) }) as unknown as PostShibaClient & { verifyInbox: ReturnType<typeof vi.fn> }

  it('an automatic check leaves PostShiba alone until the MX is in DNS', async () => {
    const ps = client('verified')
    const { db } = fake(row())
    vi.stubGlobal('fetch', dns([]))
    await verifyEmailMailbox(db, ps, 'acc', 'm1', true)
    expect(ps.verifyInbox).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('connecting tells the workspace once, and a connected mailbox is not told again', async () => {
    queued.mockClear()
    const ps = client('verified')
    const first = fake(row())
    await verifyEmailMailbox(first.db, ps, 'acc', 'm1')
    expect(first.updates[0]).toMatchObject({ mx_status: 'verified', verified_at: expect.any(String) })
    expect(queued).toHaveBeenCalledWith(first.db, 'acc', 'issues@mail.acme.com')
    queued.mockClear()
    await verifyEmailMailbox(fake(row({ mx_status: 'verified', verified_at: new Date().toISOString() })).db, ps, 'acc', 'm1')
    expect(queued).not.toHaveBeenCalled()
  })
})
