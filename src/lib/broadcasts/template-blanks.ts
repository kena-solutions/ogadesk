// The blanks of one WhatsApp template being sent to one person, each filled by the same choices a broadcast offers
// (typed text, a contact detail, a custom field, ...). Keys: 'header', 'body:<name>', 'button:<index>'.

import type { Contact } from '@/types'

import { resolveVariable, type ResolveData, type VariableMapping } from './params'

export const EMPTY_BLANK: VariableMapping = { type: 'static', value: '' }

/** What a blank comes out as for this contact; '' when nothing yet. Typed text needs no contact or data. */
export function blankValue(mapping: VariableMapping | undefined, contact: Contact | null | undefined, data: ResolveData | null): string {
  if (!mapping) return ''
  if (mapping.type === 'static') return mapping.value.trim()
  if (!contact || !data) return ''
  return resolveVariable(mapping, contact, data).trim()
}
