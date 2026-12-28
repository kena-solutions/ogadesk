import { describe, expect, it } from 'vitest'

import { chipsForDisplay, chipsFromHtml, chipsToTags, tagLabel } from './variable-chips'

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
