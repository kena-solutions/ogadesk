import { describe, expect, it } from 'vitest'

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
