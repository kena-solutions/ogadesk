// The richer {{tags}} an email or SMS template can use: custom fields, date & time, business and rotating
// text. Each is a written form of the WhatsApp wizard's VariableMapping, so all three channels work a value out
// the same way. Custom fields and contact tags are written by name. Pure (safe in the browser).
// The four original tags (name, first_name, email, phone) stay with ./variables.

import { resolveVariable, type DateFormat, type ResolveData, type VariableMapping } from '@/lib/broadcasts/params'
import { DATE_TIME_KEYS, type DateTimeKey } from '@/lib/broadcasts/smart-values'
import type { Contact } from '@/types'

import { VARIABLE_TAG_SOURCE, variableTag, type TemplateVariable } from './variables'

/** Anything in double braces that could be a tag. */
export const ANY_TAG = /\{\{([^{}<>]{1,1500})\}\}/g
const BASIC_TAG = new RegExp(`^${VARIABLE_TAG_SOURCE}$`)
const BASIC: readonly string[] = ['name', 'first_name', 'email', 'phone']

/** What names in a tag are looked up in. */
export interface TagRefs {
  customFields: { id: string; field_name: string }[]
  tags: { id: string; name: string }[]
}

export const isBasicTag = (tag: string) => BASIC_TAG.test(tag)

/** A value written inside a tag can never close it or start another. */
const safe = (s: string) => s.replace(/["{}|\\<>\r\n]/g, '').trim().slice(0, 100)
const quoted = (s: string) => `"${safe(s)}"`

// An html editor may store quotes and ampersands as entities.
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&nbsp;|\u00a0/g, ' ').replace(/&amp;/g, '&')

const unquote = (s: string | undefined) => s?.match(/^"([^"]*)"$/)?.[1]

/**
 * The inside of a tag (without braces) as a mapping; null when it is not one of ours. `value` of a custom field
 * and `tagId` of a rotation hold names here; bindTag turns them into ids.
 */
export function parseTag(inner: string): VariableMapping | null {
  const [head = '', ...rest] = decode(inner).split('|').map((p) => p.trim())
  const match = head.match(/^([a-z_]+)(?:\s*:\s*(.+))?$/)
  if (!match) return null
  const [, key, arg] = match as unknown as [string, string, string | undefined]
  let fallback: string | undefined
  let format: DateFormat | undefined
  const args: string[] = []
  for (const part of rest) {
    const def = part.match(/^default:\s*"([^"]*)"$/)
    const as = part.match(/^as:\s*(date|days_until|years_since)$/)
    if (def) fallback = def[1]
    else if (as) format = as[1] as DateFormat
    else args.push(part)
  }

  if (!arg && (BASIC.includes(key) || key === 'last_name' || key === 'company')) return { type: 'field', value: key, fallback }
  if (!arg && key === 'business_name') return { type: 'business', value: 'name' }
  if (!arg && key === 'teammate_name') return { type: 'business', value: 'teammate', fallback }
  if (key === 'custom') {
    const name = unquote(arg)
    return name ? { type: 'custom_field', value: name, format, fallback } : null
  }
  if (key === 'date') {
    if (!DATE_TIME_KEYS.includes(arg as DateTimeKey)) return null
    if (arg === 'date_in') return { type: 'datetime', value: 'date_in', days: Math.min(365, Number(args[0]) || 0) }
    if (arg === 'days_until') {
      const date = unquote(args[0])
      return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? { type: 'datetime', value: 'days_until', date } : null
    }
    return { type: 'datetime', value: arg as DateTimeKey }
  }
  if (key === 'rotate' && arg) {
    const options = args.map(unquote)
    if (options.some((o) => o === undefined)) return null
    const list = options as string[]
    if (arg === 'turns') return list.length >= 2 ? { type: 'rotate', value: 'turns', options: list } : null
    if (arg === 'weekday') return list.length === 7 ? { type: 'rotate', value: 'weekday', options: list } : null
    const tag = arg.match(/^tag\s+"([^"]*)"$/)?.[1]
    return tag && list.length === 2 ? { type: 'rotate', value: 'tag', tagId: tag, options: list } : null
  }
  return null
}

/** The tag that writes a mapping into a template; '' when something it needs is missing. */
export function mappingToTag(m: VariableMapping, refs: TagRefs): string {
  if (!m.value) return ''
  const fallback = 'fallback' in m && m.fallback && safe(m.fallback) ? ` | default: ${quoted(m.fallback)}` : ''
  switch (m.type) {
    case 'static':
      return safe(m.value)
    case 'field':
      return BASIC.includes(m.value) ? variableTag(m.value as TemplateVariable, m.fallback) : `{{${m.value}${fallback}}}`
    case 'custom_field': {
      const name = refs.customFields.find((f) => f.id === m.value)?.field_name
      return name && safe(name) ? `{{custom: ${quoted(name)}${m.format ? ` | as: ${m.format}` : ''}${fallback}}}` : ''
    }
    case 'business':
      return m.value === 'name' ? '{{business_name}}' : `{{teammate_name${fallback}}}`
    case 'datetime':
      if (m.value === 'date_in') return `{{date: date_in | ${m.days ?? 0}}}`
      if (m.value === 'days_until') return m.date ? `{{date: days_until | ${quoted(m.date)}}}` : ''
      return `{{date: ${m.value}}}`
    case 'rotate': {
      const options = (m.options ?? []).map(quoted).join(' | ')
      if (m.value !== 'tag') return `{{rotate: ${m.value} | ${options}}}`
      const tag = refs.tags.find((t) => t.id === m.tagId)?.name
      return tag && safe(tag) ? `{{rotate: tag ${quoted(tag)} | ${options}}}` : ''
    }
  }
}

/** The per-person variable a tag becomes when the email is built. Letters only, the same for the same tag. */
export function tagKey(inner: string): string {
  let a = 0x811c9dc5
  let b = 5381
  for (const ch of decode(inner).trim()) {
    const code = ch.codePointAt(0)!
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = (Math.imul(b, 33) + code) >>> 0
  }
  const letters = (n: number) => n.toString(26).replace(/[0-9a-p]/g, (c) => String.fromCharCode(97 + parseInt(c, 26)))
  return `sv_${letters(a)}_${letters(b)}`
}

/** The rich tags used anywhere in these texts, by their variable. */
export function smartTags(...sources: string[]): Map<string, VariableMapping> {
  const found = new Map<string, VariableMapping>()
  for (const source of sources) {
    for (const [tag, inner] of source.matchAll(ANY_TAG)) {
      if (isBasicTag(tag)) continue
      const mapping = parseTag(inner!)
      if (mapping) found.set(tagKey(inner!), mapping)
    }
  }
  return found
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Names become ids. A name that no longer exists stays unmatched, so the fallback is used. */
export function bindTag(m: VariableMapping, refs: TagRefs): VariableMapping {
  if (m.type === 'custom_field') return { ...m, value: refs.customFields.find((f) => same(f.field_name, m.value))?.id ?? '' }
  if (m.type === 'rotate' && m.value === 'tag') return { ...m, tagId: refs.tags.find((t) => same(t.name, m.tagId ?? ''))?.id ?? '' }
  return m
}

/** Each rich variable's value for one person. */
export function smartValues(tags: Map<string, VariableMapping>, contact: Contact, data: ResolveData): Record<string, string> {
  return Object.fromEntries([...tags].map(([key, mapping]) => [key, resolveVariable(mapping, contact, data)]))
}

/** What a preview, a test send or a part count stands in with. */
export interface Sample {
  contact?: Partial<Contact>
  businessName?: string
  timeZone?: string
  language?: string
  now?: Date
}

const SAMPLE = { id: 'sample', name: 'Amina Wanjiru', email: 'amina@example.com', phone: '+254700000000', company: 'Acme Ltd' }

export function sampleValue(m: VariableMapping, sample: Sample = {}): string {
  // Nothing is known about a real person's own fields or teammate: show the fallback, else what would go there.
  if (m.type === 'custom_field') return m.fallback || `[${m.value}]`
  if (m.type === 'business' && m.value === 'teammate') return m.fallback || '[Teammate]'
  const data: ResolveData = {
    now: sample.now ?? new Date(),
    timeZone: sample.timeZone || 'UTC',
    language: sample.language || 'en',
    run: 0,
    businessName: sample.businessName || '[Business]',
    custom: new Map(),
    teammates: new Map(),
    tags: new Map(),
  }
  // Rotating wordings show the first one.
  if (m.type === 'rotate' && m.value !== 'weekday') return m.options?.[0] ?? ''
  return resolveVariable(m, { ...SAMPLE, ...sample.contact } as Contact, data)
}

/** Sample values for the rich variables, for the part count. */
export function sampleValues(source: string, sample: Sample = {}): Record<string, string> {
  return Object.fromEntries([...smartTags(source)].map(([key, m]) => [key, sampleValue(m, sample)]))
}

/** Fills the rich tags with sample values; the four original tags are left for fillVariables. */
export function fillSample(text: string, sample: Sample = {}, escape: (s: string) => string = (s) => s): string {
  return text.replace(ANY_TAG, (tag, inner: string) => {
    if (isBasicTag(tag)) return tag
    const mapping = parseTag(inner)
    return mapping ? escape(sampleValue(mapping, sample)) : tag
  })
}

/**
 * Whether these texts read something from a saved contact, so a send must say which contact. The name always does;
 * the address you send to does not (an email's `{{email}}`, an SMS's `{{phone}}`), the other one does. Custom fields,
 * last name, company, a rotation by tag and the teammate's name do. Dates, the business name, parameters and turn or
 * weekday rotations do not.
 */
export function usesContact(channel: 'email' | 'sms', ...texts: string[]): boolean {
  const own = channel === 'email' ? 'email' : 'phone'
  for (const text of texts) {
    for (const [tag, inner] of text.matchAll(ANY_TAG)) {
      const m = tag.match(BASIC_TAG)
      if (m) {
        if (m[1] !== own) return true
        continue
      }
      const mapping = parseTag(inner!)
      if (!mapping) continue
      if (mapping.type === 'custom_field') return true
      if (mapping.type === 'field' && mapping.value !== own) return true
      if (mapping.type === 'business' && mapping.value === 'teammate') return true
      if (mapping.type === 'rotate' && mapping.value === 'tag') return true
    }
  }
  return false
}

/** Fills the rich tags with each tag's real value (by its tagKey); a tag with no value is left as it is. */
export function fillTags(text: string, values: Record<string, string>, escape: (s: string) => string = (s) => s): string {
  return text.replace(ANY_TAG, (tag, inner: string) => {
    if (isBasicTag(tag)) return tag
    const value = values[tagKey(inner)]
    return value === undefined ? tag : escape(value)
  })
}
