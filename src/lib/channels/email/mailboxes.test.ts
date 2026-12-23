import { describe, expect, it, vi } from 'vitest'

import { cleanMailbox, hasOtherMail } from './mailboxes'

const answer = (records: string[]) => (async () => new Response(JSON.stringify({ Answer: records.map((data) => ({ type: 15, data })) }))) as unknown as typeof fetch

describe('cleanMailbox', () => {
  it('lowercases the name and puts the subdomain before the domain', () => {
    expect(cleanMailbox('Issues@whatever.com', '', 'acme.com')).toEqual({ local_part: 'issues', host: 'acme.com' })
    expect(cleanMailbox('issues', 'Support', 'acme.com')).toEqual({ local_part: 'issues', host: 'support.acme.com' })
  })

  it('refuses names and subdomains that are not addresses', () => {
    for (const [local, sub] of [['', ''], ['a b', ''], ['a..b', ''], ['ok', 'no_pe'], ['ok', '-x']]) {
      expect(() => cleanMailbox(local, sub, 'acme.com')).toThrow()
    }
  })
})

describe('hasOtherMail', () => {
  it('is true for another provider, false for none or PostShiba', async () => {
    expect(await hasOtherMail('acme.com', answer(['1 smtp.google.com.']))).toBe(true)
    expect(await hasOtherMail('acme.com', answer([]))).toBe(false)
    expect(await hasOtherMail('acme.com', answer(['10 inbound.postshiba.com.']))).toBe(false)
  })
})

describe('renameEmailMailbox and setMailboxSenderName', () => {
  const stored = { id: 'm1', domain_id: 'd1', address: 'test@mail.acme.com', host: 'mail.acme.com', mx_target: 'in.x', mx_status: 'verified', sender_name: null, postshiba_inbox_id: 'old', verified_at: null, updated_at: '2026-01-01' }
  /** `taken` = another mailbox already has the new address; `updateError` = the row update fails. */
  function fake(opts: { taken?: boolean; updateError?: { code: string; message: string } } = {}) {
    const updates: Record<string, unknown>[] = []
    let reads = 0
    const chain = (table: string) => {
      const c: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'not']) c[m] = () => c
      c.maybeSingle = async () => ((reads += 1), { data: reads === 1 || (reads === 2 && opts.taken) || reads > 2 ? stored : null })
      c.update = (v: Record<string, unknown>) => { updates.push(v); const end = Object.assign(Promise.resolve({ error: opts.updateError ?? null }), { select: async () => ({ data: [{ id: 'm1' }], error: null }) }); const eq2 = { eq: () => end }; return { eq: () => eq2 } }
      return c
    }
    return { db: { from: chain } as never, updates }
  }
  const client = (over = {}) => ({ createInbox: vi.fn(async () => ({ id: 'new', webhook_secret: 's', mx_target: 'in.x', mx_status: 'verified' })), deleteInbox: vi.fn(async () => undefined), ...over }) as never

  it('cleans the sender name and clears it when empty', async () => {
    const { setMailboxSenderName } = await import('./mailboxes')
    expect(await setMailboxSenderName(fake().db, 'a1', 'm1', '  Kena "from" <Trader>\n')).toBe('Kena from Trader')
    expect(await setMailboxSenderName(fake().db, 'a1', 'm1', '   ')).toBeNull()
  })
  it('leaves the old inbox alone when the new one cannot be made', async () => {
    const { renameEmailMailbox } = await import('./mailboxes')
    const { PostShibaError } = await import('./postshiba')
    const c = client({ createInbox: vi.fn(async () => { throw new PostShibaError('down', 502) }) })
    const f = fake()
    await expect(renameEmailMailbox(f.db, c, 'a1', 'm1', 'support')).rejects.toMatchObject({ code: 'provider' })
    expect((c as { deleteInbox: ReturnType<typeof vi.fn> }).deleteInbox).not.toHaveBeenCalled()
    expect(f.updates).toEqual([])
  })
  it('makes the new inbox, repoints the same row, then deletes the old inbox', async () => {
    const { renameEmailMailbox } = await import('./mailboxes')
    const c = client()
    const f = fake()
    await renameEmailMailbox(f.db, c, 'a1', 'm1', 'Support')
    expect((c as { createInbox: ReturnType<typeof vi.fn> }).createInbox).toHaveBeenCalledWith(expect.objectContaining({ local_part: 'support', host: 'mail.acme.com' }))
    expect(f.updates[0]).toMatchObject({ local_part: 'support', address: 'support@mail.acme.com', postshiba_inbox_id: 'new' })
    expect((c as { deleteInbox: ReturnType<typeof vi.fn> }).deleteInbox).toHaveBeenCalledWith('old')
  })
  it('does nothing for the same name', async () => {
    const { renameEmailMailbox } = await import('./mailboxes')
    const c = client()
    await renameEmailMailbox(fake().db, c, 'a1', 'm1', 'test')
    expect((c as { createInbox: ReturnType<typeof vi.fn> }).createInbox).not.toHaveBeenCalled()
  })
})
