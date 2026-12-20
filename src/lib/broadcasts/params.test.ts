import { describe, expect, it } from 'vitest'
import type { Contact } from '@/types'
import { isComplete, isTimeBased, resolveVariable, resolveVariables, type ResolveData, type VariableMapping } from './params'
import { dateTimeValue } from './smart-values'

const contact = { id: 'c1', name: 'DR. ADA OBI', phone: '+2348000000000', company: '' } as Contact
const data = (over: Partial<ResolveData> = {}): ResolveData => ({
  now: new Date('2026-12-20T23:30:00Z'), // Monday 21 December, 00:30 in Lagos
  timeZone: 'Africa/Lagos',
  language: 'en_US',
  run: 0,
  businessName: 'Dataslid',
  custom: new Map([['c1', new Map([['joined', '2020-12-22T00:00:00.000Z'], ['renews', '2026-12-31']])]]),
  teammates: new Map([['c1', 'Tunde']]),
  tags: new Map([['c1', new Set(['vip'])]]),
  ...over,
})
const one = (v: VariableMapping, over?: Partial<ResolveData>) => resolveVariable(v, contact, data(over))
const clock = (iso: string, language = 'en_US') => ({ now: new Date(iso), timeZone: 'Africa/Lagos', language })

describe('date & time values', () => {
  it('uses the workspace day, not the UTC one', () => {
    expect(one({ type: 'datetime', value: 'day' })).toBe('Monday')
    expect(one({ type: 'datetime', value: 'date' })).toBe('Monday, December 21')
    expect(one({ type: 'datetime', value: 'month' }, { language: 'fr' })).toBe('décembre')
    expect(one({ type: 'datetime', value: 'year' })).toBe('2026')
  })

  it('changes the greeting at 05:00, 12:00 and 17:00', () => {
    const at = (hhmm: string) => dateTimeValue('greeting', clock(`2026-12-21T${hhmm}:00+01:00`))
    expect(['04:59', '05:00', '11:59', '12:00', '16:59', '17:00'].map(at)).toEqual([
      'Good evening', 'Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening',
    ])
    expect(dateTimeValue('greeting', clock('2026-12-21T09:00:00+01:00', 'pt_BR'))).toBe('Bom dia')
    expect(dateTimeValue('greeting', clock('2026-12-21T09:00:00+01:00', 'yo'))).toBe('Good morning')
  })

  it('counts forwards and never below zero', () => {
    expect(one({ type: 'datetime', value: 'date_in', days: 11 })).toBe('Friday, January 1')
    expect(one({ type: 'datetime', value: 'days_until', date: '2026-12-25' })).toBe('4')
    expect(one({ type: 'datetime', value: 'days_until', date: '2026-01-01' })).toBe('0')
    expect(one({ type: 'datetime', value: 'end_of_month' })).toBe('Thursday, December 31')
    expect(one({ type: 'datetime', value: 'weekend' })).toContain('26')
  })
})

describe('contact and business values', () => {
  it('takes and tidies the first and last name, without titles', () => {
    expect(one({ type: 'field', value: 'first_name', fallback: 'there' })).toBe('Ada')
    expect(one({ type: 'field', value: 'last_name', fallback: '' })).toBe('Obi')
  })

  it('falls back when empty, or when the name is only a number', () => {
    expect(one({ type: 'field', value: 'company', fallback: 'your team' })).toBe('your team')
    expect(resolveVariable({ type: 'field', value: 'first_name', fallback: 'there' }, { ...contact, name: '+234 800' }, data())).toBe('there')
  })

  it('leaves mappings saved before fallbacks as they were', () => {
    expect(one({ type: 'field', value: 'name' })).toBe('DR. ADA OBI')
    expect(one({ type: 'custom_field', value: 'renews' })).toBe('2026-12-31')
    expect(resolveVariables({ '10': { type: 'static', value: 'b' }, '2': { type: 'static', value: 'a' } }, contact, data())).toEqual(['a', 'b'])
  })

  it('formats date fields', () => {
    expect(one({ type: 'custom_field', value: 'renews', format: 'date' })).toBe('December 31, 2026')
    expect(one({ type: 'custom_field', value: 'renews', format: 'days_until' })).toBe('10')
    expect(one({ type: 'custom_field', value: 'joined', format: 'years_since' })).toBe('5')
    expect(one({ type: 'custom_field', value: 'missing', format: 'date', fallback: 'soon' })).toBe('soon')
  })

  it('reads the business and teammate, and strips what WhatsApp rejects', () => {
    expect(one({ type: 'business', value: 'name' })).toBe('Dataslid')
    expect(one({ type: 'business', value: 'teammate', fallback: 'our team' })).toBe('Tunde')
    expect(one({ type: 'static', value: ' two\nlines\t here    now ' })).toBe('two lines here now')
  })
})

describe('rotating text', () => {
  const turns: VariableMapping = { type: 'rotate', value: 'turns', options: ['a', 'b', 'c'] }

  it('gives the same person the next wording on each run', () => {
    const seen = [0, 1, 2].map((run) => one(turns, { run }))
    expect(new Set(seen).size).toBe(3)
    expect(one(turns, { run: 3 })).toBe(seen[0])
  })

  it('picks by weekday and by tag', () => {
    expect(one({ type: 'rotate', value: 'weekday', options: ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'] })).toBe('mo')
    expect(one({ type: 'rotate', value: 'tag', tagId: 'vip', options: ['yes', 'no'] })).toBe('yes')
    expect(one({ type: 'rotate', value: 'tag', tagId: 'new', options: ['yes', 'no'] })).toBe('no')
  })
})

describe('completeness', () => {
  it('asks for what each kind needs', () => {
    expect(isComplete(undefined)).toBe(false)
    expect(isComplete({ type: 'field', value: 'name' })).toBe(true)
    expect(isComplete({ type: 'field', value: 'name', fallback: ' ' })).toBe(false)
    expect(isComplete({ type: 'datetime', value: 'days_until' })).toBe(false)
    expect(isComplete({ type: 'datetime', value: 'greeting' })).toBe(true)
    expect(isComplete({ type: 'business', value: 'name' })).toBe(true)
    expect(isComplete({ type: 'rotate', value: 'turns', options: ['a', ''] })).toBe(false)
    expect(isComplete({ type: 'rotate', value: 'tag', options: ['a', 'b'] })).toBe(false)
  })

  it('knows which values go stale', () => {
    expect(isTimeBased({ type: 'datetime', value: 'greeting' })).toBe(true)
    expect(isTimeBased({ type: 'custom_field', value: 'x', format: 'days_until' })).toBe(true)
    expect(isTimeBased({ type: 'custom_field', value: 'x', format: 'date' })).toBe(false)
    expect(isTimeBased({ type: 'rotate', value: 'turns' })).toBe(false)
  })
})
