import { describe, expect, it } from 'vitest'

import { applyContactValues, contactTagsIn, namePart } from './contact-values'

describe('contactTagsIn', () => {
  it('lists contact and custom field tags once, with a fallback, leaving automatic and parameter tags out', () => {
    const text = 'Hi {{first_name}} {{first_name | default: "there"}} {{custom: "Plan"}} {{business_name}} {{date: today}} {{param.code}}'
    expect(contactTagsIn(text)).toEqual([{ key: 'first_name', fallback: 'there' }, { key: 'custom:Plan' }])
  })
})

describe('applyContactValues', () => {
  it('replaces only the tags given a value, fallback tags included', () => {
    const text = 'Hi {{first_name | default: "there"}}, {{last_name}} {{param.code}}'
    expect(applyContactValues(text, { first_name: 'Ada' })).toBe('Hi Ada, {{last_name}} {{param.code}}')
    expect(applyContactValues(text, { first_name: '' })).toBe(text)
  })
  it('reads a tag an html editor stored with entities, and escapes the answer', () => {
    expect(applyContactValues('<p>{{custom: &quot;Plan&quot;}}</p>', { 'custom:Plan': '<b>"Pro"' }, { html: true })).toBe('<p>&lt;b&gt;&quot;Pro&quot;</p>')
  })
  it('never lets an answer become a tag', () => {
    expect(applyContactValues('{{name}}', { name: '{{param.code}}' })).toBe('param.code')
  })
})

describe('namePart', () => {
  it('takes the first or the rest of a whole name', () => {
    expect(namePart('first_name', ' Ada King Lovelace ')).toBe('Ada')
    expect(namePart('last_name', 'Ada King Lovelace')).toBe('King Lovelace')
    expect(namePart('name', 'Ada Lovelace')).toBe('Ada Lovelace')
  })
})
