// What an automation or flow condition can check, and whether a rule is finished. A condition is the same
// FilterGroup as the contact filter: contact fields are evaluated by the database exactly as there, and the
// fields below (the message, the conversation, the time) are evaluated in code.

import { OPERATORS_BY_KIND, isRelativeDate, valueShape, type FilterFieldKind } from '@/lib/segments/operators'
import { isGroup, type FilterGroup, type FilterOperator, type FilterRule } from '@/lib/segments/types'
import { kindOf } from '@/lib/segments/validate'

export type ConditionKind = 'segment' | 'text' | 'answer' | 'channel' | 'assignee' | 'reply' | 'clock' | 'weekday' | 'date_now'

const TEXT: FilterOperator[] = ['contains_any', 'contains_all', 'contains_none', 'equals', 'not_equals', 'starts_with', 'is_empty', 'is_set']
const ONE_OF: FilterOperator[] = ['is_any_of', 'is_none_of']

export const CONDITION_OPERATORS: Record<ConditionKind, FilterOperator[]> = {
  segment: ONE_OF,
  text: TEXT,
  answer: [...TEXT, 'gt', 'gte', 'lt', 'lte'],
  channel: ONE_OF,
  assignee: [...ONE_OF, 'is_empty', 'is_set'],
  reply: ONE_OF,
  clock: ['between', 'not_between'],
  weekday: ONE_OF,
  date_now: ['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'between'],
}

const FIXED: Record<string, ConditionKind> = {
  segment: 'segment',
  'msg.text': 'text',
  'msg.subject': 'text',
  channel: 'channel',
  assignee: 'assignee',
  reply: 'reply',
  'time.clock': 'clock',
  'time.weekday': 'weekday',
  'time.date': 'date_now',
}

/** A form answer or saved flow variable is stored as `var:<its key>`. */
export const ANSWER_PREFIX = 'var:'

export function conditionKind(field: string): ConditionKind | null {
  if (field.startsWith(ANSWER_PREFIX)) return 'answer'
  return FIXED[field] ?? null
}

export const usesTimeZone = (group: FilterGroup): boolean =>
  group.rules.some((r) => (isGroup(r) ? usesTimeZone(r) : r.field.startsWith('time.')))

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY = /^\d{4}-\d{2}-\d{2}/

const filled = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && String(v).trim() !== ''

function values(rule: FilterRule): unknown[] | null {
  const shape = valueShape(rule.operator)
  if (shape === 'none') return []
  if (shape === 'single') return filled(rule.value) ? [rule.value] : null
  const list = rule.value
  if (!Array.isArray(list) || !list.every(filled)) return null
  return (shape === 'pair' ? list.length === 2 : list.length > 0) ? list : null
}

/**
 * Whether a rule can be evaluated. The database skips a contact rule it cannot read, which could make a condition
 * match everyone, so anything this rejects stops the step instead.
 *
 * `customKinds` are the workspace's custom fields; null when they are not at hand (activation checks).
 */
export function isRuleReadable(rule: FilterRule, customKinds: Record<string, FilterFieldKind> | null): boolean {
  const own = conditionKind(rule.field)
  let kind: FilterFieldKind | null = null
  if (own) {
    if (rule.field === ANSWER_PREFIX) return false
    if (!CONDITION_OPERATORS[own].includes(rule.operator)) return false
  } else if (!customKinds && rule.field.startsWith('cf:')) {
    if (!UUID.test(rule.field.slice(3))) return false
  } else {
    kind = kindOf(rule.field, customKinds ?? {})
    if (!kind || !OPERATORS_BY_KIND[kind].includes(rule.operator)) return false
  }

  const list = values(rule)
  if (!list) return false
  if (list.length === 0) return true
  if (kind === 'tags') return list.every((v) => UUID.test(String(v)))
  if (kind === 'number') return list.every((v) => Number.isFinite(Number(v)))
  if (kind === 'date' || kind === 'datetime' || kind === 'created_at' || own === 'date_now') {
    return list.every((v) => isRelativeDate(v) || DAY.test(String(v)))
  }
  if (own === 'clock') return list.every((v) => CLOCK.test(String(v)))
  if (own === 'answer' && ['gt', 'gte', 'lt', 'lte'].includes(rule.operator)) return list.every((v) => Number.isFinite(Number(v)))
  return true
}

/** The first unfinished rule's field, '' when there are no rules at all, or null when the condition is complete. */
export function unfinishedRule(group: FilterGroup, customKinds: Record<string, FilterFieldKind> | null = null): string | null {
  if (!Array.isArray(group.rules) || group.rules.length === 0) return ''
  for (const item of group.rules) {
    const bad = isGroup(item) ? unfinishedRule(item, customKinds) : isRuleReadable(item, customKinds) ? null : item.field
    if (bad !== null) return bad
  }
  return null
}

/** Every rule, nested ones included. */
export function allRules(group: FilterGroup): FilterRule[] {
  return group.rules.flatMap((r) => (isGroup(r) ? allRules(r) : [r]))
}

/** The rule group of a condition step or node saved with the builder; null for one saved before it. */
export function conditionFilter(config: unknown): FilterGroup | null {
  const filter = (config as { filter?: FilterGroup } | null | undefined)?.filter
  return filter && Array.isArray(filter.rules) ? filter : null
}
