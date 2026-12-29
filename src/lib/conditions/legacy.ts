// Conditions saved before the rule builder had one subject, operand and comparison. The engines still run them as
// they are; the builders show them as rules, and saving an edit stores the rules.

import { FILTER_VERSION, type FilterGroup, type FilterRule } from '@/lib/segments/types'
import { LEGACY_CONDITION_TIMEZONE } from '@/lib/automations/time-of-day'
import { ANSWER_PREFIX, conditionFilter } from './fields'

export interface ConditionRules {
  filter: FilterGroup
  timezone?: string
}

const group = (...rules: FilterRule[]): FilterGroup => ({ version: FILTER_VERSION, op: 'and', rules })
const str = (v: unknown) => (typeof v === 'string' ? v : '')

export function automationCondition(config: Record<string, unknown>): ConditionRules {
  const timezone = str(config.timezone) || undefined
  const filter = conditionFilter(config)
  if (filter) return { filter, timezone }

  const operand = str(config.operand).trim()
  const value = str(config.value)
  switch (config.subject) {
    case 'tag_presence':
      return { filter: operand ? group({ field: 'tags', operator: 'has_any', value: [operand] }) : group() }
    case 'contact_field':
      return { filter: operand ? group({ field: operand, operator: 'equals', value }) : group() }
    case 'message_content':
      return { filter: value.trim() ? group({ field: 'msg.text', operator: 'contains_any', value: [value.trim()] }) : group() }
    case 'time_of_day': {
      const [from, to] = operand.split('-')
      const pad = (s: string) => s.trim().padStart(5, '0')
      return { filter: from && to ? group({ field: 'time.clock', operator: 'between', value: [pad(from), pad(to)] }) : group(), timezone: timezone ?? LEGACY_CONDITION_TIMEZONE }
    }
    case 'in_segment':
      return { filter: operand ? group({ field: 'segment', operator: 'is_any_of', value: [operand] }) : group() }
    case 'reply_id':
      return { filter: operand ? group({ field: 'reply', operator: 'is_any_of', value: [operand] }) : group() }
    default:
      return { filter: group() }
  }
}

export function flowCondition(config: Record<string, unknown>): ConditionRules {
  const timezone = str(config.timezone) || undefined
  const filter = conditionFilter(config)
  if (filter) return { filter, timezone }

  const key = str(config.subject_key).trim()
  const value = str(config.value)
  if (!key) return { filter: group() }
  if (config.subject === 'tag') return { filter: group({ field: 'tags', operator: config.operator === 'absent' ? 'has_none' : 'has_any', value: [key] }) }

  const answer = config.subject !== 'contact_field'
  const field = answer ? `${ANSWER_PREFIX}${key}` : key
  if (config.operator === 'present') return { filter: group({ field, operator: 'is_set' }) }
  if (config.operator === 'absent') return { filter: group({ field, operator: 'is_empty' }) }
  if (config.operator === 'contains') return { filter: group(answer ? { field, operator: 'contains_any', value: value ? [value] : [] } : { field, operator: 'contains', value }) }
  return { filter: group({ field, operator: 'equals', value }) }
}
