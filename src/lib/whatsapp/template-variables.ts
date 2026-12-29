// A WhatsApp template's numbered blanks ({{1}}, {{2}}) and what each one stands for. Meta wants them numbered from 1 with
// no gaps; people want to add, move and delete them freely. These pure helpers keep both true, and keep each blank's
// saved choice attached to the right number. Safe in the browser.

import type { VariableMapping } from '@/lib/broadcasts/params'
import { DATE_TIME_KEYS } from '@/lib/broadcasts/smart-values'
import { tagLabel } from '@/lib/templates/variable-chips'
import { mappingToTag, sampleValue, type Sample, type TagRefs } from '@/lib/templates/variable-tags'

export type VariableDefaults = Record<string, VariableMapping>

const POSITIONAL = /\{\{(\d+)\}\}/g
const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '')

/** One saved choice, checked field by field; null when it is not a valid choice. */
export function cleanMapping(raw: unknown): VariableMapping | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  const value = text(m.value)
  const fallback = text(m.fallback, 40)
  switch (m.type) {
    case 'static':
      return value ? { type: 'static', value } : null
    case 'field':
      return value ? { type: 'field', value, ...(fallback ? { fallback } : {}) } : null
    case 'custom_field': {
      const format = m.format === 'date' || m.format === 'days_until' || m.format === 'years_since' ? m.format : undefined
      return value ? { type: 'custom_field', value, ...(format ? { format } : {}), ...(fallback ? { fallback } : {}) } : null
    }
    case 'datetime': {
      if (!(DATE_TIME_KEYS as readonly string[]).includes(value)) return null
      const days = typeof m.days === 'number' && Number.isFinite(m.days) ? Math.min(365, Math.max(0, Math.round(m.days))) : undefined
      const date = typeof m.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.date) ? m.date : undefined
      return { type: 'datetime', value: value as never, ...(days !== undefined ? { days } : {}), ...(date ? { date } : {}) }
    }
    case 'business':
      return value === 'name' || value === 'teammate' ? { type: 'business', value, ...(fallback ? { fallback } : {}) } : null
    case 'rotate': {
      if (value !== 'turns' && value !== 'weekday' && value !== 'tag') return null
      const options = Array.isArray(m.options) ? m.options.map((o) => text(o, 100)).slice(0, 7) : []
      const tagId = text(m.tagId, 64)
      return { type: 'rotate', value, options, ...(tagId ? { tagId } : {}) }
    }
    default:
      return null
  }
}

/** The saved choices that belong to a blank still in the body, each valid; everything else is dropped. */
export function cleanVariableDefaults(input: unknown, body: string): VariableDefaults {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const present = new Set([...body.matchAll(POSITIONAL)].map((m) => m[1]!))
  const out: VariableDefaults = {}
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!present.has(key)) continue
    const m = cleanMapping(raw)
    if (m) out[key] = m
  }
  return out
}

/** Numbers the blanks 1, 2, 3… in the order they appear, and moves each saved choice with its blank. */
export function renumber(body: string, defaults: VariableDefaults): { body: string; defaults: VariableDefaults } {
  const order: string[] = []
  for (const m of body.matchAll(POSITIONAL)) if (!order.includes(m[1]!)) order.push(m[1]!)
  const next = new Map(order.map((old, i) => [old, String(i + 1)]))
  const out: VariableDefaults = {}
  for (const [old, now] of next) if (defaults[old]) out[now] = defaults[old]!
  return { body: body.replace(POSITIONAL, (_t, n: string) => `{{${next.get(n)}}}`), defaults: out }
}

/** A new blank at `caret` with its choice; everything is renumbered. `index` is the number it ended up with. */
export function insertVariable(body: string, caret: number, defaults: VariableDefaults, mapping: VariableMapping | null): { body: string; defaults: VariableDefaults; index: number } {
  const used = [...body.matchAll(POSITIONAL)].map((m) => Number(m[1]))
  const fresh = String(Math.max(0, ...used) + 1)
  const at = Math.min(Math.max(0, caret), body.length)
  const withTag = body.slice(0, at) + `{{${fresh}}}` + body.slice(at)
  const nextDefaults = mapping ? { ...defaults, [fresh]: mapping } : defaults
  const out = renumber(withTag, nextDefaults)
  const index = [...out.body.slice(0, at + fresh.length + 4).matchAll(POSITIONAL)].length
  return { ...out, index: Math.max(1, Math.min(index, [...out.body.matchAll(POSITIONAL)].length)) }
}

/** Takes a blank (all places it is used) out of the body with its choice, and renumbers. */
export function removeVariable(body: string, index: string, defaults: VariableDefaults): { body: string; defaults: VariableDefaults } {
  const rest = { ...defaults }
  delete rest[index]
  return renumber(body.replace(new RegExp(`[ \\t]?\\{\\{${index}\\}\\}`, 'g'), ''), rest)
}

/** Which blanks the body has, in order. */
export const blanksIn = (body: string): string[] => [...new Set([...body.matchAll(POSITIONAL)].map((m) => m[1]!))]

/** The short name shown for a choice ("First name", "Course", "Parameter: 123456"); '' when there is nothing yet. */
export function mappingLabel(m: VariableMapping | undefined, refs: TagRefs): string {
  if (!m) return ''
  if (m.type === 'static') return m.value ? m.value : ''
  const tag = mappingToTag(m, refs)
  return tag ? tagLabel(tag.slice(2, -2)) : ''
}

/** What Meta's required example for a blank can be: from the choice itself. A typed value is its own example. */
export function sampleFor(m: VariableMapping | undefined, refs: TagRefs, sample: Sample = {}): string {
  if (!m) return ''
  if (m.type === 'static') return m.value
  const named = m.type === 'custom_field' ? { ...m, value: refs.customFields.find((f) => f.id === m.value)?.field_name ?? '' } : m
  return sampleValue(named, sample)
}
