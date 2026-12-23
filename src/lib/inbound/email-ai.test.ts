import { describe, expect, it } from 'vitest'

import { aiMayAnswerEmail, emailSkipReason, isNoReplyAddress } from './email-ai'

const mail = (over = {}) => ({ automated: false, unverified: false, fromEmail: 'ada@customer.com', ...over })

describe('aiMayAnswerEmail', () => {
  it('answers a person', () => expect(aiMayAnswerEmail(mail(), ['acme.com'])).toBe(true))
  it.each([['automated', { automated: true }], ['unverified', { unverified: true }], ['no-reply', { fromEmail: 'no-reply@shop.com' }], ['bounce', { fromEmail: 'mailer-daemon@x.com' }]])('does not answer %s mail', (_n, over) => {
    expect(aiMayAnswerEmail(mail(over), [])).toBe(false)
  })
  it("does not answer the workspace's own addresses or their subdomains", () => {
    expect(aiMayAnswerEmail(mail({ fromEmail: 'sales@acme.com' }), ['acme.com'])).toBe(false)
    expect(aiMayAnswerEmail(mail({ fromEmail: 'x@support.acme.com' }), ['acme.com'])).toBe(false)
    expect(aiMayAnswerEmail(mail({ fromEmail: 'x@notacme.com' }), ['acme.com'])).toBe(true)
  })
})

describe('isNoReplyAddress', () => {
  it('spots machine senders but not people', () => {
    for (const a of ['noreply@x.com', 'no-reply@x.com', 'donotreply@x.com', 'notifications@x.com', 'postmaster@x.com']) expect(isNoReplyAddress(a)).toBe(true)
    for (const a of ['ada@x.com', 'reply@x.com', 'norma@x.com']) expect(isNoReplyAddress(a)).toBe(false)
  })
})

describe('emailSkipReason', () => {
  it('names why', () => {
    expect(emailSkipReason(mail(), [])).toBeNull()
    expect(emailSkipReason(mail({ unverified: true }), [])).toBe('unverified_sender')
    expect(emailSkipReason(mail({ automated: true }), [])).toBe('automated_email')
    expect(emailSkipReason(mail({ fromEmail: 'noreply@x.com' }), [])).toBe('no_reply_address')
    expect(emailSkipReason(mail({ fromEmail: 'a@acme.com' }), ['acme.com'])).toBe('own_address')
  })
})
