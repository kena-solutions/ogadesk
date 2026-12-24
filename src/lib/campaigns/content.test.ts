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

describe('buildTemplateEmail', () => {
  const base = { subject: 'Hi {{first_name | default: "there"}}', html: '<p>Hello {{first_name | default: "friend"}} {{evil}} {% x %}</p><a href="https://shop.test/a?x=1&amp;y=2">Shop</a> <a href="mailto:a@b.co">Mail</a> <a href="https://shop.test/a?x=1&amp;y=2">Again</a>', text: 'Hello {{first_name}} {{evil}}', previewText: 'Peek {{first_name}}', businessName: 'Acme {{x}}', siteUrl: 'https://app.test' }
  it('turns our variables into Liquid and makes every other brace harmless', async () => {
    const { buildTemplateEmail } = await import('./content')
    const out = buildTemplateEmail(base)
    expect(out.html).toContain('{{ first_name | default: "friend" | escape }}')
    expect(out.html).toContain('&#123;&#123;evil}}')
    expect(out.html).toContain('&#123;% x %}')
    expect(out.html).not.toMatch(/\{\{\s*evil/)
    expect(out.text).toContain('{{ first_name }}')
    expect(out.text).toContain('{ {evil}}')
    expect(out.subject).toBe('Hi {{ first_name | default: "there" }}')
    expect(out.html).toContain('Peek {{ first_name | escape }}')
    expect(out.html).toContain('Acme &#123;&#123;x}}')
  })
  it('tracks web links by index, once each, and leaves mail links alone', async () => {
    const { buildTemplateEmail } = await import('./content')
    const out = buildTemplateEmail(base)
    expect(out.links).toEqual(['https://shop.test/a?x=1&y=2'])
    expect(out.html.match(/c\/\{\{ t \}\}\/0/g)).toHaveLength(2)
    expect(out.html).toContain('href="mailto:a@b.co"')
    expect(out.html).not.toContain('shop.test')
  })
  it('adds the unsubscribe link and the open pixel', async () => {
    const { buildTemplateEmail } = await import('./content')
    const out = buildTemplateEmail(base)
    expect(out.html).toContain('href="{{ unsubscribe_url }}"')
    expect(out.html).toContain('https://app.test/api/channels/email/o/{{ t }}')
    expect(out.text).toContain('Unsubscribe: {{ unsubscribe_url }}')
  })
})

describe('renderLiquid', () => {
  it('fills a person in, with fallbacks and escaping', async () => {
    const { renderLiquid } = await import('./content')
    const src = '{{ first_name | default: "there" | escape }} | {{ name | escape }} | {{ email }} | {{ unknown }} | {{ unsubscribe_url }}'
    expect(renderLiquid(src, { first_name: '', name: 'A <b> & Co', email: 'a@b.co', unsubscribe_url: 'https://u.test/x' })).toBe('there | A &lt;b&gt; &amp; Co | a@b.co |  | https://u.test/x')
  })
})
