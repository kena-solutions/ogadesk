// A template's contact tags ({{first_name}}, {{custom: "Plan"}}) replaced by values the sender already has, such as a
// form lead's answers. A tag given no value is left as it is, so the contact's saved details or the tag's fallback
// still fill it. Pure (safe in the browser).

import { ANY_TAG, parseTag } from './variable-tags'

/** What a tag is keyed by when a value replaces it: `first_name`, `custom:Plan`. Null for tags that stay automatic. */
export function contactTagKey(inner: string): string | null {
  const m = parseTag(inner)
  if (m?.type === 'field') return m.value
  if (m?.type === 'custom_field') return `custom:${m.value}`
  return null
}

export interface ContactTag {
  key: string
  fallback?: string
}

/** The replaceable tags written in these texts, once each, in order. */
export function contactTagsIn(...texts: string[]): ContactTag[] {
  const found = new Map<string, ContactTag>()
  for (const text of texts) {
    for (const [, inner] of text.matchAll(ANY_TAG)) {
      const key = contactTagKey(inner!)
      if (!key) continue
      const m = parseTag(inner!)
      const fallback = m && 'fallback' in m ? m.fallback : undefined
      if (!found.has(key) || (fallback && !found.get(key)!.fallback)) found.set(key, { key, ...(fallback ? { fallback } : {}) })
    }
  }
  return [...found.values()]
}

/** The first or last part of a whole name, when a name tag is filled from the form's one Name field. */
export function namePart(key: string, value: string): string {
  const [first = '', ...rest] = value.trim().split(/\s+/)
  if (key === 'first_name') return first
  if (key === 'last_name') return rest.join(' ')
  return value
}

// Braces go, so a typed answer can never become a tag of its own.
const safe = (v: string) => v.replace(/[{}]/g, '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200)
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function applyContactValues(text: string, values: Record<string, string>, opts: { html?: boolean } = {}): string {
  return text.replace(ANY_TAG, (tag, inner: string) => {
    const key = contactTagKey(inner)
    const value = key && Object.hasOwn(values, key) ? safe(values[key]!) : ''
    if (!value) return tag
    return opts.html ? escapeHtml(value) : value
  })
}
