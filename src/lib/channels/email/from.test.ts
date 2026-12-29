import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'

import { listFromOptions, pickFrom, resolveFrom } from './from'

/** Answers a select with what was set up for its table, whatever filters it carries. */
function fakeDb(tables: Record<string, unknown>): SupabaseClient {
  const query = (table: string) => {
    const rows = tables[table]
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'order', 'limit']) chain[m] = () => chain
    chain.maybeSingle = async () => ({ data: Array.isArray(rows) ? (rows[0] ?? null) : (rows ?? null) })
    chain.then = (ok: (v: unknown) => unknown) => ok({ data: rows ?? null })
    return chain
  }
  return { from: query } as unknown as SupabaseClient
}

const sender = { local_part: 'hi', name: 'Tradersense', domain: { id: 'd1', domain: 'tradersense.ng', sending_allowed: true } }
const mailbox = { local_part: 'issues', host: 'mail.tradersense.ng', address: 'issues@mail.tradersense.ng', sender_name: 'Support', domain: { domain: 'tradersense.ng' } }

describe('resolveFrom', () => {
  it('sends from the chosen sender, with its name, and replies to a mailbox on that domain', async () => {
    const db = fakeDb({ email_senders: sender, email_mailboxes: [{ address: 'issues@mail.tradersense.ng' }] })
    expect(await resolveFrom(db, 'a', { senderId: 's1' })).toEqual({ from: 'hi@tradersense.ng', replyTo: 'issues@mail.tradersense.ng', name: 'Tradersense' })
  })

  it('has no reply-to when the domain has no mailbox', async () => {
    const db = fakeDb({ email_senders: sender, email_mailboxes: [] })
    expect((await resolveFrom(db, 'a', { senderId: 's1' }))?.replyTo).toBeUndefined()
  })

  it('falls back to the mailbox when the sender is on a domain that cannot send', async () => {
    const db = fakeDb({ email_senders: { ...sender, domain: { ...sender.domain, sending_allowed: false } }, email_mailboxes: [mailbox] })
    expect(await resolveFrom(db, 'a', { senderId: 's1' })).toEqual({ from: 'issues@tradersense.ng', replyTo: 'issues@mail.tradersense.ng', name: 'Support' })
  })

  it('falls back to the mailbox when the sender does not exist (another workspace, or deleted)', async () => {
    const db = fakeDb({ email_senders: null, email_mailboxes: [mailbox] })
    expect((await resolveFrom(db, 'a', { senderId: 'gone' }))?.from).toBe('issues@tradersense.ng')
  })

  it('uses the mailbox as before when no sender is chosen', async () => {
    const own = { ...mailbox, host: 'tradersense.ng', address: 'issues@tradersense.ng' }
    const db = fakeDb({ email_mailboxes: [own] })
    expect(await resolveFrom(db, 'a', { mailboxId: 'm1' })).toEqual({ from: 'issues@tradersense.ng', replyTo: undefined, name: 'Support' })
  })

  it('is null when there is nothing to send from', async () => {
    expect(await resolveFrom(fakeDb({ email_mailboxes: [] }), 'a', {})).toBeNull()
  })
})

describe('listFromOptions / pickFrom', () => {
  const rows = {
    email_senders: [{ id: 's1', local_part: 'hi', name: 'Shop', domain: { domain: 'shop.com', sending_allowed: true } }, { id: 's2', local_part: 'x', name: 'X', domain: { domain: 'bad.com', sending_allowed: false } }],
    email_mailboxes: [{ id: 'm1', local_part: 'help', host: 'mail.shop.com', address: 'help@mail.shop.com', sender_name: 'Help', domain: { domain: 'shop.com', sending_allowed: true } }],
  }
  it('lists verified senders first, then mailboxes, and leaves out a domain that cannot send', async () => {
    const o = await listFromOptions(fakeDb(rows), 'a')
    expect(o.map((x) => x.address)).toEqual(['hi@shop.com', 'help@shop.com'])
    expect(o[0]).toMatchObject({ senderId: 's1', mailboxId: null })
    expect(o[1]).toMatchObject({ senderId: null, mailboxId: 'm1' })
  })
  it('finds an address whatever its case, and refuses one that is not the workspace\'s', async () => {
    const db = fakeDb(rows)
    expect((await pickFrom(db, 'a', ' HI@Shop.com ')).option?.senderId).toBe('s1')
    const none = await pickFrom(db, 'a', 'evil@x.com')
    expect(none.option).toBeNull()
    expect(none.options).toHaveLength(2)
  })
})
