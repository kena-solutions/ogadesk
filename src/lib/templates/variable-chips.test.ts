import { describe, expect, it } from 'vitest'

import type { Block } from './blocks'
import { chipsForDisplay, chipsFromHtml, chipsToTags, replaceNthTag, tagLabel } from './variable-chips'

describe('tagLabel', () => {
  it('names the tag in words', () => {
    expect(tagLabel('first_name | default: "there"')).toBe('First name')
    expect(tagLabel('email')).toBe('Email')
    expect(tagLabel('custom: "Plan"')).toBe('Plan')
    expect(tagLabel('date: greeting')).toBe('Date: Greeting')
    expect(tagLabel('business_name')).toBe('Business name')
    expect(tagLabel('rotate: turns | "a" | "b"')).toBe('Rotating text')
  })
  it('shows an unknown tag as written, shortened', () => {
    expect(tagLabel('mystery')).toBe('mystery')
    expect(tagLabel('x'.repeat(60))).toHaveLength(28)
  })
})

describe('chips', () => {
  const html = '<p>Hello {{first_name | default: "there"}}, <a href="https://x.test/?e={{email}}">go</a></p>'
  it('shows chips with the real syntax on hover, and leaves attributes alone', () => {
    const out = chipsForDisplay(html)
    expect(out).toContain('>First name</span>')
    expect(out).toContain('title="{{ first_name | default: &quot;there&quot; }}"')
    expect(out).toContain('href="https://x.test/?e={{email}}"')
  })
  it('turns into editor chips and back to the same plain tags', () => {
    const editor = chipsFromHtml(html)
    expect(editor).toContain('<span data-variable="first_name | default: &quot;there&quot;">')
    expect(editor).toContain('href="https://x.test/?e={{email}}"')
    expect(chipsToTags(editor)).toBe(html)
  })
  it('does nothing to text without tags', () => {
    expect(chipsFromHtml('<p>Hi</p>')).toBe('<p>Hi</p>')
    expect(chipsToTags('<p>Hi</p>')).toBe('<p>Hi</p>')
  })
})

describe('replaceNthTag', () => {
  const text = { id: 'a', type: 'text', text: 'Hi {{first_name}} and {{first_name}}', html: '<p>Hi {{first_name}} and {{first_name}}</p>', align: 'left', color: '', size: 16 } as Block
  it('changes only the chosen one of two identical tags, in html and plain text', () => {
    const out = replaceNthTag(text, 'first_name', 'email', 1) as typeof text & { html: string }
    expect(out.html).toBe('<p>Hi {{first_name}} and {{email}}</p>')
    expect((out as { text: string }).text).toBe('Hi {{first_name}} and {{email}}')
  })
  it('finds a tag with quotes however it is written, and escapes html', () => {
    const b = { ...text, html: '<p>Hi {{first_name | default: &quot;there&quot;}}</p>' } as Block
    const out = replaceNthTag(b, 'first_name | default: "there"', 'first_name | default: "friend"', 0) as { html: string }
    expect(out.html).toBe('<p>Hi {{first_name | default: "friend"}}</p>')
  })
  it('works on a title and a button, and returns the block when there is no such tag', () => {
    const title = { id: 'b', type: 'title', text: 'Hello {{name}}', level: 1, align: 'left', color: '' } as Block
    expect((replaceNthTag(title, 'name', 'first_name', 0) as { text: string }).text).toBe('Hello {{first_name}}')
    expect(replaceNthTag(title, 'email', 'phone', 0)).toBe(title)
    expect(replaceNthTag(title, 'name', 'phone', 1)).toBe(title)
  })
})
