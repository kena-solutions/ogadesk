// What each recipient's {{1}}, {{2}}… become. Shared by the browser send, the server scheduler, the test send,
// the wizard preview and resume.

import type { SupabaseClient } from '@supabase/supabase-js'
import { zonedDayKey } from '@/lib/ai/usage-days'
import { dateTimeValue, daysUntil, longDate, weekdayOf, yearsSince, type DateTimeKey } from '@/lib/broadcasts/smart-values'
import { fetchAllInChunks } from '@/lib/supabase/paged-query'
import type { Contact } from '@/types'

export type DateFormat = 'date' | 'days_until' | 'years_since'
export type RotateMode = 'turns' | 'weekday' | 'tag'

/**
 * Variable mapping - each template placeholder (by key, usually "1", "2", …) is resolved at send time.
 * `field` maps to a contact column (or the first / last name); `custom_field` to the contact_custom_values row for
 * the custom_fields.id in `value`; `datetime` is worked out from the clock; `business` from the workspace;
 * `rotate` picks one of `options` (weekday: 7 lines, Sunday first; tag: [has the tag, has not]).
 * `fallback` is used when the value comes out empty; mappings saved before it existed have none.
 */
export type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string; fallback?: string }
  | { type: 'custom_field'; value: string; fallback?: string; format?: DateFormat }
  | { type: 'datetime'; value: DateTimeKey | ''; days?: number; date?: string }
  | { type: 'business'; value: 'name' | 'teammate' | ''; fallback?: string }
  | { type: 'rotate'; value: RotateMode | ''; options?: string[]; tagId?: string }

/** contactId → (customFieldId → value). */
export type CustomValueIndex = Map<string, Map<string, string>>

/** Everything besides the contact row that a value can depend on. */
export interface ResolveData {
  now: Date
  timeZone: string
  /** The template's language: greetings and dates are written in it. */
  language: string
  /** How many times the repeat has run, so rotating text moves on. */
  run: number
  businessName: string
  custom: CustomValueIndex
  /** contactId → name of the teammate assigned to their conversation. */
  teammates: Map<string, string>
  /** contactId → tag ids. */
  tags: Map<string, Set<string>>
}

/** Keys are typically "1","2",... - numeric-aware sort keeps {{1}} before {{10}}. */
export function variableKeys(variables: Record<string, VariableMapping>): string[] {
  return Object.keys(variables).sort((a, b) => {
    const an = Number(a)
    const bn = Number(b)
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn
    return a.localeCompare(b)
  })
}

/** Whether a value can differ between the moment it was stored and the moment it is sent. */
export function isTimeBased(v: VariableMapping): boolean {
  if (v.type === 'datetime') return true
  if (v.type === 'rotate') return v.value === 'weekday'
  return v.type === 'custom_field' && (v.format === 'days_until' || v.format === 'years_since')
}

/** Whether the sender has filled in everything this mapping needs. */
export function isComplete(v: VariableMapping | undefined): boolean {
  if (!v?.value?.trim()) return false
  if (v.type === 'datetime') return v.value !== 'days_until' || !!v.date
  if (v.type === 'rotate') {
    const options = v.options ?? []
    if (v.value === 'weekday') return options.length === 7 && options.every((o) => o.trim())
    if (options.length < 2 || !options.every((o) => o.trim())) return false
    return v.value !== 'tag' || !!v.tagId
  }
  // A fallback that exists but was cleared; older mappings have none.
  return !('fallback' in v) || v.fallback === undefined || !!v.fallback.trim() || (v.type === 'business' && v.value === 'name')
}

// WhatsApp rejects a parameter with new lines, tabs or runs of spaces.
const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

/** 'ADA OBI' and 'ada obi' → 'Ada Obi'; anything with mixed case is left as typed. */
function tidyName(name: string): string {
  if (name !== name.toUpperCase() && name !== name.toLowerCase()) return name
  return name.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())
}

const TITLES = /^(mr|mrs|ms|miss|mx|dr|prof|engr|chief|alhaji|alhaja|pastor|rev|sir)\.?$/i

function nameParts(name: string): { first: string; last: string } {
  // A "name" with no letters in it is a phone number.
  if (!/\p{L}/u.test(name)) return { first: '', last: '' }
  const words = clean(name).split(' ')
  while (words.length > 1 && TITLES.test(words[0])) words.shift()
  return { first: words[0] ?? '', last: words.length > 1 ? words[words.length - 1] : '' }
}

function fieldValue(v: VariableMapping & { type: 'field' }, contact: Contact): string {
  const name = contact.name ?? ''
  const values: Record<string, string | undefined> = {
    name,
    first_name: nameParts(name).first,
    last_name: nameParts(name).last,
    phone: contact.phone,
    email: contact.email,
    company: contact.company,
  }
  const value = values[v.value] ?? ''
  const isName = v.value === 'first_name' || v.value === 'last_name' || (v.value === 'name' && v.fallback !== undefined)
  return isName ? tidyName(value) : value
}

function customValue(v: VariableMapping & { type: 'custom_field' }, contact: Contact, data: ResolveData): string {
  const raw = data.custom.get(contact.id)?.get(v.value) ?? ''
  if (!v.format || !raw) return raw
  // A plain date is stored as midnight UTC: read it as written. A date with a time is a real instant.
  const timed = raw.length > 10 && !/T00:00(:00(\.000)?)?(Z|\+00:00)?$/.test(raw) && !Number.isNaN(Date.parse(raw))
  const day = timed ? zonedDayKey(raw, data.timeZone) : raw.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return ''
  if (v.format === 'date') return longDate(day, data.language)
  const today = zonedDayKey(data.now, data.timeZone)
  return String(v.format === 'days_until' ? daysUntil(day, today) : yearsSince(day, today))
}

/** A steady number per person, so each gets the wordings in turn across repeat runs. */
function turnOf(contact: Contact, run: number): number {
  let hash = 0
  for (const ch of contact.id || contact.phone || '') hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return hash + run
}

function rotateValue(v: VariableMapping & { type: 'rotate' }, contact: Contact, data: ResolveData): string {
  const options = v.options ?? []
  if (v.value === 'weekday') return options[weekdayOf(data.now, data.timeZone)] ?? ''
  if (v.value === 'tag') return options[data.tags.get(contact.id)?.has(v.tagId ?? '') ? 0 : 1] ?? ''
  return options.length ? options[turnOf(contact, data.run) % options.length] : ''
}

/** One placeholder's value for one contact; '' when there is nothing to put there. */
export function resolveVariable(v: VariableMapping, contact: Contact, data: ResolveData): string {
  switch (v.type) {
    case 'static':
      return clean(v.value)
    case 'field':
      return clean(fieldValue(v, contact)) || clean(v.fallback ?? '')
    case 'custom_field':
      return clean(customValue(v, contact, data)) || clean(v.fallback ?? '')
    case 'datetime':
      return v.value ? clean(dateTimeValue(v.value, data, v)) : ''
    case 'business':
      return clean(v.value === 'name' ? data.businessName : (data.teammates.get(contact.id) ?? '')) || clean(v.fallback ?? '')
    case 'rotate':
      return clean(rotateValue(v, contact, data))
    default:
      return ''
  }
}

export function resolveVariables(variables: Record<string, VariableMapping>, contact: Contact, data: ResolveData): string[] {
  return variableKeys(variables).map((key) => resolveVariable(variables[key], contact, data))
}

interface LoadOptions {
  accountId: string
  contactIds: string[]
  language: string
  /** Only what these need is loaded; leave out to load everything (the live preview). */
  variables?: Record<string, VariableMapping>
  now?: Date
  run?: number
}

export async function loadResolveData(db: SupabaseClient, opts: LoadOptions): Promise<ResolveData> {
  const used = opts.variables ? Object.values(opts.variables) : null
  const needs = (test: (v: VariableMapping) => boolean) => !used || used.some(test)
  // CSV rows that are not saved yet have no database id.
  const ids = opts.contactIds.filter((id) => id && !id.startsWith('csv-'))

  const { data: account } = await db.from('accounts').select('name, timezone').eq('id', opts.accountId).maybeSingle()
  const workspace = account as { name?: string; timezone?: string } | null

  return {
    now: opts.now ?? new Date(),
    timeZone: workspace?.timezone || 'UTC',
    language: opts.language,
    run: opts.run ?? 0,
    businessName: workspace?.name ?? '',
    custom: needs((v) => v.type === 'custom_field') ? await fetchCustomValueIndex(db, ids) : new Map(),
    teammates: needs((v) => v.type === 'business' && v.value === 'teammate') ? await fetchTeammates(db, opts.accountId, ids) : new Map(),
    tags: needs((v) => v.type === 'rotate' && v.value === 'tag') ? await fetchTags(db, ids) : new Map(),
  }
}

/** Bulk-fetch contact_custom_values for a set of contacts. */
export async function fetchCustomValueIndex(db: SupabaseClient, contactIds: string[]): Promise<CustomValueIndex> {
  const index: CustomValueIndex = new Map()
  const rows = await fetchAllInChunks<{ contact_id: string; custom_field_id: string; value: string | null }, string>(
    contactIds,
    (slice, from, to) =>
      db.from('contact_custom_values').select('contact_id, custom_field_id, value').in('contact_id', slice).order('id').range(from, to),
  )
  for (const row of rows) {
    const bucket = index.get(row.contact_id) ?? new Map<string, string>()
    bucket.set(row.custom_field_id, row.value ?? '')
    index.set(row.contact_id, bucket)
  }
  return index
}

async function fetchTeammates(db: SupabaseClient, accountId: string, contactIds: string[]): Promise<Map<string, string>> {
  const conversations = await fetchAllInChunks<{ contact_id: string; assigned_agent_id: string | null }, string>(
    contactIds,
    (slice, from, to) =>
      db.from('conversations').select('contact_id, assigned_agent_id').eq('account_id', accountId).in('contact_id', slice).not('assigned_agent_id', 'is', null).order('id').range(from, to),
  )
  if (conversations.length === 0) return new Map()
  const { data } = await db.from('profiles').select('user_id, full_name').in('user_id', [...new Set(conversations.map((c) => c.assigned_agent_id!))])
  const names = new Map(((data ?? []) as { user_id: string; full_name: string | null }[]).map((p) => [p.user_id, p.full_name ?? '']))
  return new Map(conversations.map((c) => [c.contact_id, nameParts(names.get(c.assigned_agent_id!) ?? '').first]))
}

async function fetchTags(db: SupabaseClient, contactIds: string[]): Promise<Map<string, Set<string>>> {
  const rows = await fetchAllInChunks<{ contact_id: string; tag_id: string }, string>(contactIds, (slice, from, to) =>
    db.from('contact_tags').select('contact_id, tag_id').in('contact_id', slice).order('id').range(from, to),
  )
  const tags = new Map<string, Set<string>>()
  for (const row of rows) tags.set(row.contact_id, (tags.get(row.contact_id) ?? new Set()).add(row.tag_id))
  return tags
}
