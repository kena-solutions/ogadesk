import type { SupabaseClient } from '@supabase/supabase-js'

import { zonedDayKey } from '@/lib/ai/usage-days'
import { isWithinTimeWindow, isValidTimeZone } from '@/lib/automations/time-of-day'
import { weekdayOf } from '@/lib/broadcasts/smart-values'
import { DEFAULT_CHANNEL } from '@/lib/channels/registry'
import type { FilterFieldKind } from '@/lib/segments/operators'
import { FILTER_VERSION, isGroup, type FilterGroup, type FilterRule } from '@/lib/segments/types'
import { allRules, conditionKind, unfinishedRule, ANSWER_PREFIX } from './fields'

export interface ConditionData {
  db: SupabaseClient
  accountId: string
  contactId: string | null
  /** The conversation the run is about; the contact's latest one when not known. */
  conversationId?: string | null
  channel?: string | null
  messageText?: string
  emailSubject?: string
  /** Form answers or saved flow variables. */
  vars?: Record<string, unknown>
  replyId?: string
  /** For time rules; the workspace's when unset. */
  timeZone?: string | null
  now?: Date
}

interface Conversation {
  channel: string | null
  assigned_agent_id: string | null
}

interface Context extends ConditionData {
  now: Date
  zone: string
  conversation: () => Promise<Conversation | null>
}

/** Whether the condition holds. Throws, rather than guess, when a rule cannot be read. */
export async function evaluateFilterCondition(filter: FilterGroup, data: ConditionData): Promise<boolean> {
  const rules = unfinishedRule(filter) === '' ? [] : allRules(filter)
  if (rules.length === 0) throw new Error('This condition has no rules')

  const customKinds = rules.some((r) => r.field.startsWith('cf:')) ? await loadCustomKinds(data) : {}
  const bad = unfinishedRule(filter, customKinds)
  if (bad !== null) throw new Error(`This condition has a rule that is unfinished or uses a deleted field (${bad || 'empty group'})`)

  let zone = data.timeZone
  if (!isValidTimeZone(zone)) {
    const { data: account } = await data.db.from('accounts').select('timezone').eq('id', data.accountId).maybeSingle()
    zone = (account as { timezone?: string } | null)?.timezone
  }

  let found: Promise<Conversation | null> | undefined
  const context: Context = {
    ...data,
    now: data.now ?? new Date(),
    zone: isValidTimeZone(zone) ? zone : 'UTC',
    conversation: () => (found ??= loadConversation(data)),
  }
  return evaluateGroup(filter, context, customKinds)
}

async function loadCustomKinds({ db, accountId }: ConditionData): Promise<Record<string, FilterFieldKind>> {
  const { data, error } = await db.from('custom_fields').select('id, field_type').eq('account_id', accountId).is('table_id', null).is('archived_at', null)
  if (error) throw new Error(`Could not read the custom fields: ${error.message}`)
  return Object.fromEntries(((data ?? []) as { id: string; field_type: FilterFieldKind }[]).map((f) => [f.id, f.field_type]))
}

async function loadConversation({ db, accountId, contactId, conversationId }: ConditionData): Promise<Conversation | null> {
  if (!conversationId && !contactId) return null
  const query = db.from('conversations').select('channel, assigned_agent_id').eq('account_id', accountId)
  const { data } = await (conversationId ? query.eq('id', conversationId) : query.eq('contact_id', contactId!).order('created_at', { ascending: false }).limit(1)).maybeSingle()
  return data as Conversation | null
}

async function inFilter(context: Context, filter: unknown): Promise<boolean> {
  if (!context.contactId) return false
  const { data, error } = await context.db.rpc('contact_in_filter', { p_contact_id: context.contactId, p_account_id: context.accountId, p_filter: filter })
  if (error) throw new Error(`Could not check the contact: ${error.message}`)
  return data === true
}

async function evaluateGroup(group: FilterGroup, context: Context, customKinds: Record<string, FilterFieldKind>): Promise<boolean> {
  const any = group.op === 'or'
  const contactRules: FilterRule[] = []
  const ownRules: FilterRule[] = []
  const groups: FilterGroup[] = []
  for (const item of group.rules) {
    if (isGroup(item)) groups.push(item)
    else (conditionKind(item.field) ? ownRules : contactRules).push(item)
  }

  // "Any" is settled by the first true, "all" by the first false.
  for (const rule of ownRules) {
    if ((await evaluateRule(rule, context)) === any) return any
  }
  if (contactRules.length > 0) {
    // The contact's own fields go to the database together, so they behave exactly as in the contact filter.
    if ((await inFilter(context, { version: FILTER_VERSION, op: group.op, rules: contactRules })) === any) return any
  }
  for (const nested of groups) {
    if ((await evaluateGroup(nested, context, customKinds)) === any) return any
  }
  return !any
}

const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : [])
const oneOf = (rule: FilterRule, matches: (wanted: string) => boolean) => list(rule.value).some(matches) === (rule.operator === 'is_any_of')

function compareText(rule: FilterRule, raw: unknown): boolean {
  const text = String(raw ?? '').trim().toLowerCase()
  const one = String(rule.value ?? '').trim().toLowerCase()
  const words = list(rule.value).map((w) => w.trim().toLowerCase())
  switch (rule.operator) {
    case 'contains_any':
      return words.some((w) => text.includes(w))
    case 'contains_all':
      return words.every((w) => text.includes(w))
    case 'contains_none':
      return !words.some((w) => text.includes(w))
    case 'equals':
      return text === one
    case 'not_equals':
      return text !== one
    case 'starts_with':
      return text.startsWith(one)
    case 'is_empty':
      return text === ''
    case 'is_set':
      return text !== ''
    default: {
      // gt / gte / lt / lte: an answer that is not a number matches none of them.
      const a = text === '' ? NaN : Number(text.replace(/,/g, ''))
      const b = Number(one)
      if (!Number.isFinite(a)) return false
      return rule.operator === 'gt' ? a > b : rule.operator === 'gte' ? a >= b : rule.operator === 'lt' ? a < b : a <= b
    }
  }
}

/** A relative date ('today', '-7d') or a plain date, as YYYY-MM-DD in the given zone. */
export function resolveDay(value: string, now: Date, timeZone: string): string {
  const v = value.trim().toLowerCase()
  const relative = v === 'today' ? ['+', '0', 'd'] : v === 'yesterday' ? ['-', '1', 'd'] : v === 'tomorrow' ? ['+', '1', 'd'] : /^([+-])(\d{1,5})([dwmy])$/.exec(v)?.slice(1)
  if (!relative) return v.slice(0, 10)
  const [sign, amount, unit] = relative
  const n = (sign === '-' ? -1 : 1) * Number(amount)
  const [y, m, d] = zonedDayKey(now, timeZone).split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d))
  if (unit === 'd') day.setUTCDate(d + n)
  else if (unit === 'w') day.setUTCDate(d + n * 7)
  else {
    // Like Postgres intervals: 31 January plus one month is the end of February, not 3 March.
    day.setUTCDate(1)
    day.setUTCMonth(day.getUTCMonth() + (unit === 'y' ? n * 12 : n))
    day.setUTCDate(Math.min(d, new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate()))
  }
  return day.toISOString().slice(0, 10)
}

function compareDay(rule: FilterRule, context: Context): boolean {
  const today = zonedDayKey(context.now, context.zone)
  const day = (v: unknown) => resolveDay(String(v), context.now, context.zone)
  if (rule.operator === 'between') {
    const [a, b] = list(rule.value).map(day).sort()
    return today >= a && today <= b
  }
  const other = day(rule.value)
  switch (rule.operator) {
    case 'eq':
      return today === other
    case 'neq':
      return today !== other
    case 'gt':
      return today > other
    case 'gte':
      return today >= other
    case 'lt':
      return today < other
    default:
      return today <= other
  }
}

async function evaluateRule(rule: FilterRule, context: Context): Promise<boolean> {
  switch (conditionKind(rule.field)) {
    case 'text':
      return compareText(rule, rule.field === 'msg.subject' ? context.emailSubject : context.messageText)
    case 'answer':
      return compareText(rule, context.vars?.[rule.field.slice(ANSWER_PREFIX.length)])
    case 'channel': {
      const channel = context.channel ?? (await context.conversation())?.channel ?? DEFAULT_CHANNEL
      return oneOf(rule, (wanted) => wanted === channel)
    }
    case 'assignee': {
      const agent = (await context.conversation())?.assigned_agent_id ?? null
      if (rule.operator === 'is_empty') return !agent
      if (rule.operator === 'is_set') return !!agent
      return oneOf(rule, (wanted) => wanted === agent)
    }
    case 'reply':
      return oneOf(rule, (wanted) => wanted === context.replyId)
    case 'clock': {
      const [from, to] = list(rule.value)
      return isWithinTimeWindow(`${from}-${to}`, context.now, context.zone) === (rule.operator === 'between')
    }
    case 'weekday': {
      const day = String(weekdayOf(context.now, context.zone))
      return oneOf(rule, (wanted) => wanted === day)
    }
    case 'date_now':
      return compareDay(rule, context)
    case 'segment': {
      const ids = list(rule.value)
      const { data, error } = await context.db.from('segments').select('id, filter').eq('account_id', context.accountId).in('id', ids)
      if (error) throw new Error(`Could not read the segments: ${error.message}`)
      const segments = (data ?? []) as { id: string; filter: unknown }[]
      if (segments.length < new Set(ids).size) throw new Error('This condition uses a segment that was deleted')
      let member = false
      for (const segment of segments) {
        if ((member = await inFilter(context, segment.filter))) break
      }
      return member === (rule.operator === 'is_any_of')
    }
    default:
      return false
  }
}

