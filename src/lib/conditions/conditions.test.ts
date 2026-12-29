import { describe, expect, it } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'
import { FILTER_VERSION, type FilterGroup, type FilterRule } from '@/lib/segments/types'
import { conditionWarnings, replyChoices } from './context'
import { evaluateFilterCondition, resolveDay, type ConditionData } from './evaluate'
import { unfinishedRule } from './fields'
import { automationCondition, flowCondition } from './legacy'

const TAG = '11111111-1111-4111-8111-111111111111'
const FIELD = '22222222-2222-4222-8222-222222222222'

const group = (rules: (FilterRule | FilterGroup)[], op: 'and' | 'or' = 'and'): FilterGroup => ({ version: FILTER_VERSION, op, rules })
const rule = (field: string, operator: FilterRule['operator'], value?: unknown): FilterRule => ({ field, operator, value })

/** A database that answers contact rules with `contact`, and records what was asked. */
function fake(options: { contact?: boolean; segments?: { id: string; filter: unknown }[]; customFields?: { id: string; field_type: string }[] } = {}) {
  const asked: unknown[] = []
  const db = {
    from: (table: string) => {
      const rows =
        table === 'custom_fields' ? (options.customFields ?? []) : table === 'segments' ? (options.segments ?? []) : table === 'accounts' ? { timezone: 'Africa/Lagos' } : { channel: 'email', assigned_agent_id: 'agent-1' }
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        is: () => b,
        in: () => b,
        order: () => b,
        limit: () => b,
        maybeSingle: async () => ({ data: rows }),
        then: (done: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
      }
      return b
    },
    rpc: async (_name: string, args: { p_filter: unknown }) => {
      asked.push(args.p_filter)
      return { data: options.contact ?? true, error: null }
    },
  }
  return { db: db as unknown as SupabaseClient, asked }
}

// 23:30 UTC on Tuesday 29 December 2026 is 00:30 on Wednesday in Lagos.
const NOW = new Date('2026-12-29T23:30:00Z')

const run = (filter: FilterGroup, data: Partial<ConditionData> = {}, options: Parameters<typeof fake>[0] = {}) =>
  evaluateFilterCondition(filter, { db: fake(options).db, accountId: 'a', contactId: 'c', now: NOW, ...data })

const one = (field: string, operator: FilterRule['operator'], value: unknown, data: Partial<ConditionData> = {}) => run(group([rule(field, operator, value)]), data)

describe('message and answer rules', () => {
  const data = { messageText: 'I want the Pro PRICE', vars: { budget: '1,200', city: '' } }

  it('compares words without caring about capitals', async () => {
    expect(await one('msg.text', 'contains_any', ['price', 'cost'], data)).toBe(true)
    expect(await one('msg.text', 'contains_all', ['price', 'cost'], data)).toBe(false)
    expect(await one('msg.text', 'contains_none', ['refund'], data)).toBe(true)
    expect(await one('msg.text', 'starts_with', 'i want', data)).toBe(true)
    expect(await one('msg.text', 'equals', 'price', data)).toBe(false)
    expect(await one('msg.text', 'not_equals', 'price', data)).toBe(true)
  })

  it('reads saved answers, as numbers where asked', async () => {
    expect(await one('var:budget', 'gt', '1000', data)).toBe(true)
    expect(await one('var:budget', 'lt', '1000', data)).toBe(false)
    expect(await one('var:city', 'is_empty', undefined, data)).toBe(true)
    expect(await one('var:missing', 'gte', '0', data)).toBe(false)
  })
})

describe('conversation and time rules', () => {
  it('uses the conversation for channel and assignee', async () => {
    expect(await one('channel', 'is_any_of', ['email'])).toBe(true)
    expect(await one('channel', 'is_any_of', ['email'], { channel: 'whatsapp' })).toBe(false)
    expect(await one('assignee', 'is_any_of', ['agent-1'])).toBe(true)
    expect(await one('assignee', 'is_empty', undefined)).toBe(false)
    expect(await one('reply', 'is_none_of', ['yes'], { replyId: 'no' })).toBe(true)
  })

  it('works out the time in the chosen zone, across midnight', async () => {
    expect(await one('time.clock', 'between', ['22:00', '06:00'], { timeZone: 'UTC' })).toBe(true)
    expect(await one('time.clock', 'not_between', ['00:00', '01:00'], { timeZone: 'UTC' })).toBe(true)
    // The workspace's zone when none is set.
    expect(await one('time.clock', 'between', ['00:00', '01:00'])).toBe(true)
    expect(await one('time.weekday', 'is_any_of', ['3'])).toBe(true)
    expect(await one('time.date', 'eq', '2026-12-30')).toBe(true)
    expect(await one('time.date', 'between', ['today', '+7d'])).toBe(true)
    expect(await one('time.date', 'lt', 'today')).toBe(false)
  })

  it('resolves relative dates like the database does', () => {
    expect(resolveDay('+1m', new Date('2027-01-31T12:00:00Z'), 'UTC')).toBe('2027-02-28')
    expect(resolveDay('-7d', NOW, 'UTC')).toBe('2026-12-22')
  })
})

describe('contact rules, segments and groups', () => {
  it('sends the contact rules to the database together, with the group’s all/any', async () => {
    const { db, asked } = fake()
    const rules = [rule('tags', 'has_any', [TAG]), rule('company', 'contains', 'Ltd')]
    await evaluateFilterCondition(group(rules, 'or'), { db, accountId: 'a', contactId: 'c' })
    expect(asked).toEqual([group(rules, 'or')])
  })

  it('combines nested groups', async () => {
    const no = rule('msg.text', 'contains_any', ['nothing'])
    const yes = rule('tags', 'has_any', [TAG])
    expect(await run(group([no, group([yes])], 'or'))).toBe(true)
    expect(await run(group([no, group([yes])], 'and'))).toBe(false)
  })

  it('checks segment membership', async () => {
    const segments = [{ id: 's1', filter: group([]) }]
    expect(await run(group([rule('segment', 'is_any_of', ['s1'])]), {}, { segments })).toBe(true)
    expect(await run(group([rule('segment', 'is_none_of', ['s1'])]), {}, { segments })).toBe(false)
  })

  it('stops rather than match everyone when a rule cannot be read', async () => {
    await expect(run(group([]))).rejects.toThrow()
    await expect(run(group([rule('tags', 'has_any', [])]))).rejects.toThrow('tags')
    await expect(run(group([rule(`cf:${FIELD}`, 'equals', 'x')]))).rejects.toThrow('deleted field')
    await expect(run(group([rule('segment', 'is_any_of', ['gone'])]))).rejects.toThrow('deleted')
    await expect(run(group([rule('msg.text', 'contains_any', ['a']), rule('nope', 'equals', 'x')]))).rejects.toThrow('nope')
    expect(await run(group([rule(`cf:${FIELD}`, 'equals', 'x')]), {}, { customFields: [{ id: FIELD, field_type: 'text' }] })).toBe(true)
  })

  it('knows a finished rule from an unfinished one', () => {
    expect(unfinishedRule(group([rule('tags', 'has_any', [TAG])]))).toBeNull()
    expect(unfinishedRule(group([rule('time.clock', 'between', ['09:00', ''])]))).toBe('time.clock')
    expect(unfinishedRule(group([rule('var:', 'is_set')]))).toBe('var:')
  })
})

describe('conditions saved before the rules', () => {
  it('shows each automation shape as the rule with the same meaning', async () => {
    const of = (config: Record<string, unknown>) => automationCondition(config).filter.rules[0]
    expect(of({ subject: 'tag_presence', operand: TAG })).toEqual(rule('tags', 'has_any', [TAG]))
    expect(of({ subject: 'contact_field', operand: 'company', value: 'Kena' })).toEqual(rule('company', 'equals', 'Kena'))
    expect(of({ subject: 'message_content', value: 'price' })).toEqual(rule('msg.text', 'contains_any', ['price']))
    expect(of({ subject: 'in_segment', operand: 's1' })).toEqual(rule('segment', 'is_any_of', ['s1']))
    expect(of({ subject: 'reply_id', operand: 'yes' })).toEqual(rule('reply', 'is_any_of', ['yes']))
    const night = automationCondition({ subject: 'time_of_day', operand: '18:00-9:00' })
    expect(night).toEqual({ filter: group([rule('time.clock', 'between', ['18:00', '09:00'])]), timezone: 'UTC' })
    // 23:30 UTC is inside 18:00-09:00, before and after conversion.
    expect(await run(night.filter, { timeZone: night.timezone })).toBe(true)
  })

  it('shows each flow shape the same way', () => {
    const of = (config: Record<string, unknown>) => flowCondition(config).filter.rules[0]
    expect(of({ subject: 'tag', subject_key: TAG, operator: 'absent' })).toEqual(rule('tags', 'has_none', [TAG]))
    expect(of({ subject: 'var', subject_key: 'city', operator: 'contains', value: 'Lag' })).toEqual(rule('var:city', 'contains_any', ['Lag']))
    expect(of({ subject: 'contact_field', subject_key: 'email', operator: 'present' })).toEqual({ field: 'email', operator: 'is_set' })
  })
})

describe('what an automation offers', () => {
  const steps = [
    { cid: '1', step_type: 'send_buttons', step_config: { buttons: [{ id: 'y', title: 'Yes please' }] } },
    { cid: '2', step_type: 'condition', step_config: {} },
    { cid: '3', step_type: 'send_list', step_config: { sections: [{ rows: [{ id: 'later', title: 'Later' }] }] } },
  ]

  it('lists the buttons sent before the condition by their labels', () => {
    expect(replyChoices(steps, '2', {})).toEqual([{ value: 'y', label: 'Yes please' }])
  })

  it('warns about rules the trigger cannot satisfy', () => {
    const filter = group([rule('msg.subject', 'contains_any', ['x'])])
    expect(conditionWarnings(filter, 'keyword_match', { channels: ['email'] })).toEqual([])
    expect(conditionWarnings(filter, 'tag_added', {})).toEqual(['warnSubject'])
  })
})
