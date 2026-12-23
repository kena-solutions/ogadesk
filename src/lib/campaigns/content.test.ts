import { describe, expect, it } from 'vitest'

import { buildEmail, findLinks, recipientVariables } from './content'
import { looksAutomatic, readRecipientToken, recipientToken } from './tracking'

const base = { businessName: 'Acme <Ltd>', siteUrl: 'https://x.test' }

describe('buildEmail', () => {
  it('escapes html, keeps variables and tracks links by index', () => {
    const b = buildEmail({ ...base, subject: 'Hi {{name}}', body: 'Hello {{ first_name }} <b>\nSee https://shop.test/a?x=1&y=2, and https://shop.test/a?x=1&y=2.' })
    expect(b.links).toEqual(['https://shop.test/a?x=1&y=2'])
    expect(b.html).toContain('Hello {{ first_name | escape }} &lt;b&gt;<br>See <a href="https://x.test/api/channels/email/c/{{ t }}/0">')
    expect(b.html).not.toContain('<b>')
    expect(b.html).toContain('Acme &lt;Ltd&gt;')
    expect(b.html).toContain('/o/{{ t }}')
    expect(b.html).toContain('{{ unsubscribe_url }}')
    expect(b.subject).toBe('Hi {{ name }}')
    expect(b.text).toContain('Unsubscribe: {{ unsubscribe_url }}')
  })
  it('makes any other Liquid harmless', () => {
    const b = buildEmail({ ...base, subject: '{% if x %}{{ secret }}', body: '{{ secret }} {% assign a = 1 %} {{name}}' })
    expect(b.html).not.toMatch(/\{\{ secret|\{%/)
    expect(b.text).not.toMatch(/\{\{ secret|\{%/)
    expect(b.subject).not.toMatch(/\{\{ secret|\{%/)
    expect(b.text).toContain('{{ name }}')
  })
  it('finds each link once, without trailing punctuation', () => {
    expect(findLinks('a https://a.test/x. b https://b.test) c https://a.test/x')).toEqual(['https://a.test/x', 'https://b.test'])
  })
  it('splits a name into a first name', () => {
    expect(recipientVariables({ name: ' Ada  Lovelace ', email: 'a@b.co' }, { t: 't', unsubscribe_url: 'u' })).toMatchObject({ name: 'Ada  Lovelace', first_name: 'Ada', email: 'a@b.co' })
  })
})

describe('recipient token', () => {
  const id = '0b7f7a52-2f1c-4c53-9a0e-3b6c1f1d2a10'
  it('round-trips and rejects changes', () => {
    const t = recipientToken(id)
    expect(readRecipientToken(t)).toBe(id)
    expect(readRecipientToken(`${t}.gif`)).toBe(id)
    expect(readRecipientToken(t.replace('0b7f', 'ffff'))).toBeNull()
    expect(readRecipientToken(`${id}.AAAA`)).toBeNull()
    expect(readRecipientToken('x')).toBeNull()
  })
})

describe('looksAutomatic', () => {
  it('flags scanners, missing agents and instant clicks', () => {
    expect(looksAutomatic(null, 'open', null)).toBe(true)
    expect(looksAutomatic('Mozilla/5.0 (via ggpht.com GoogleImageProxy)', 'open', null)).toBe(true)
    expect(looksAutomatic('Mozilla/5.0 Chrome', 'click', 1000)).toBe(true)
    expect(looksAutomatic('Mozilla/5.0 Chrome', 'click', 60_000)).toBe(false)
  })
})
