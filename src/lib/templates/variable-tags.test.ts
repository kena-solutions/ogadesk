import { describe, expect, it } from 'vitest'

import { renderLiquid, toLiquid } from '@/lib/campaigns/content'
import { loadSmartValues } from '@/lib/campaigns/smart-tags'
import { buildSms } from '@/lib/channels/sms/estimate'
import type { VariableMapping } from '@/lib/broadcasts/params'

import { ANY_TAG, bindTag, fillSample, mappingToTag, parseTag, smartTags, tagKey, fillTags, usesContact } from './variable-tags'

const refs = { customFields: [{ id: 'f1', field_name: 'Course' }], tags: [{ id: 't1', name: 'VIP' }] }
const inner = (tag: string) => [...tag.matchAll(ANY_TAG)][0]![1]!

const CHOICES: [VariableMapping, string][] = [
  [{ type: 'field', value: 'first_name', fallback: 'there' }, '{{first_name | default: "there"}}'],
  [{ type: 'field', value: 'company' }, '{{company}}'],
  [{ type: 'custom_field', value: 'f1', fallback: 'our course' }, '{{custom: "Course" | default: "our course"}}'],
  [{ type: 'custom_field', value: 'f1', format: 'days_until' }, '{{custom: "Course" | as: days_until}}'],
  [{ type: 'datetime', value: 'greeting' }, '{{date: greeting}}'],
  [{ type: 'datetime', value: 'date_in', days: 7 }, '{{date: date_in | 7}}'],
  [{ type: 'datetime', value: 'days_until', date: '2027-01-31' }, '{{date: days_until | "2027-01-31"}}'],
  [{ type: 'business', value: 'name' }, '{{business_name}}'],
  [{ type: 'business', value: 'teammate', fallback: 'the team' }, '{{teammate_name | default: "the team"}}'],
  [{ type: 'rotate', value: 'turns', options: ['Hi', 'Hello'] }, '{{rotate: turns | "Hi" | "Hello"}}'],
  [{ type: 'rotate', value: 'tag', tagId: 't1', options: ['a', 'b'] }, '{{rotate: tag "VIP" | "a" | "b"}}'],
]

describe('variable tags', () => {
  it.each(CHOICES)('writes %o and reads it back', (mapping, tag) => {
    expect(mappingToTag(mapping, refs)).toBe(tag)
    const read = parseTag(inner(tag))!
    expect(mappingToTag(bindTag(read, refs), refs)).toBe(tag)
  })

  it('leaves the original four tags to the old path', () => {
    expect(smartTags('{{name}} {{first_name | default: "there"}} {{email}} {{phone}}').size).toBe(0)
    expect(toLiquid('Hi {{first_name | default: "there"}}', 'html')).toBe('Hi {{ first_name | default: "there" | escape }}')
  })

  it('turns a rich tag into a plain variable, escaped in html', () => {
    const tag = '{{custom: "Course" | default: "x"}}'
    const key = tagKey(inner(tag))
    expect(key).toMatch(/^sv_[a-z]+_[a-z]+$/)
    expect(toLiquid(tag, 'html')).toBe(`{{ ${key} | escape }}`)
    expect(renderLiquid(toLiquid(tag, 'html'), { [key]: '<b>' })).toBe('&lt;b&gt;')
    // An html editor's entities are the same tag.
    expect(tagKey('custom: &quot;Course&quot; | default: &quot;x&quot;')).toBe(key)
  })

  it('cannot be used to inject Liquid or markup', () => {
    expect(mappingToTag({ type: 'business', value: 'teammate', fallback: '"}} {% x %} <b>' }, refs)).toBe('{{teammate_name | default: "% x % b"}}')
    expect(toLiquid('{{ secret }} {% if %}', 'text')).toBe('{ { secret }} { % if %}')
    expect(toLiquid('{{date: nonsense}}', 'html')).toBe('&#123;&#123;date: nonsense}}')
  })

  it('shows sample values', () => {
    const now = new Date('2027-01-01T08:00:00Z')
    expect(fillSample('{{date: greeting}}, {{custom: "Course"}} at {{business_name}}', { businessName: 'Kena', now })).toBe('Good morning, [Course] at Kena')
  })

  it('puts given values into a text', () => {
    const body = 'Hi {{first_name}}, {{business_name}} here'
    const key = tagKey('business_name')
    expect(buildSms(body, { name: 'Ada Obi' }, 'link', { [key]: 'Kena' })).toBe('Hi Ada, Kena here\nStop: link')
  })

  it('looks nothing up for a campaign without rich tags', async () => {
    const values = await loadSmartValues(null as never, { accountId: 'a', campaignId: 'c', sources: ['Hi {{name}}'], contactIds: ['1'] })
    expect(values('1', {})).toEqual({})
  })
})

describe('usesContact', () => {
  it('is true for details read from a saved contact', () => {
    expect(usesContact('email', 'Hi {{first_name}}')).toBe(true)
    expect(usesContact('email', '{{name | default: "friend"}}')).toBe(true)
    expect(usesContact('email', '{{custom: "Course"}}')).toBe(true)
    expect(usesContact('email', '{{company}}')).toBe(true)
    expect(usesContact('email', '{{teammate_name}}')).toBe(true)
    expect(usesContact('sms', '{{rotate: tag "VIP" | "a" | "b"}}')).toBe(true)
  })
  it('is false for the address sent to, parameters, dates and the business', () => {
    expect(usesContact('email', 'Code {{param.code}} for {{email}} on {{date: today}} from {{business_name}}')).toBe(false)
    expect(usesContact('sms', 'Call {{phone}}')).toBe(false)
    expect(usesContact('email', '{{rotate: turns | "a" | "b"}}')).toBe(false)
  })
  it('counts the other address as a contact detail', () => {
    expect(usesContact('email', '{{phone}}')).toBe(true)
    expect(usesContact('sms', '{{email}}')).toBe(true)
  })
  it('looks in every text it is given', () => {
    expect(usesContact('email', 'plain', '<p>Hi {{first_name}}</p>')).toBe(true)
  })
})

describe('fillTags', () => {
  it('fills rich tags from the map, escapes, and leaves basic and unknown tags', () => {
    const tag = '{{custom: "Course"}}'
    const key = tagKey(inner(tag))
    expect(fillTags(`A ${tag} B {{first_name}} {{date: nope}}`, { [key]: 'Rust <3' }, (v) => v.replace(/</g, '&lt;'))).toBe('A Rust &lt;3 B {{first_name}} {{date: nope}}')
  })
})
