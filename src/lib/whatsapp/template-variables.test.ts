import { describe, expect, it } from 'vitest'

import type { VariableMapping } from '@/lib/broadcasts/params'

import { blanksIn, cleanMapping, cleanVariableDefaults, insertVariable, mappingLabel, removeVariable, renumber, sampleFor } from './template-variables'

const first: VariableMapping = { type: 'field', value: 'first_name', fallback: 'there' }
const refs = { customFields: [{ id: 'f1', field_name: 'Course' }], tags: [] }

describe('renumber', () => {
  it('numbers blanks by order of appearance and moves their choices along', () => {
    const out = renumber('Hi {{3}}, order {{1}} and {{3}} again', { '3': first, '1': { type: 'static', value: 'A1' } })
    expect(out.body).toBe('Hi {{1}}, order {{2}} and {{1}} again')
    expect(out.defaults).toEqual({ '1': first, '2': { type: 'static', value: 'A1' } })
  })
  it('leaves text without blanks alone', () => {
    expect(renumber('Hello', {})).toEqual({ body: 'Hello', defaults: {} })
  })
})

describe('insertVariable', () => {
  it('adds the next blank at the caret', () => {
    const out = insertVariable('Hi , your order {{1}} shipped', 3, { '1': { type: 'static', value: 'A1' } }, first)
    expect(out.body).toBe('Hi {{1}}, your order {{2}} shipped')
    expect(out.defaults['1']).toEqual(first)
    expect(out.defaults['2']).toEqual({ type: 'static', value: 'A1' })
    expect(out.index).toBe(1)
  })
  it('appends at the end and numbers from 1', () => {
    expect(insertVariable('Code: ', 99, {}, null).body).toBe('Code: {{1}}')
    expect(insertVariable('Code: ', 99, {}, first).index).toBe(1)
  })
})

describe('removeVariable', () => {
  it('removes every use, its choice, and closes the numbering', () => {
    const out = removeVariable('Hi {{1}}, order {{2}}', '1', { '1': first, '2': { type: 'static', value: 'A1' } })
    expect(out.body).toBe('Hi, order {{1}}')
    expect(out.defaults).toEqual({ '1': { type: 'static', value: 'A1' } })
  })
})

describe('cleanVariableDefaults', () => {
  it('keeps only valid choices for blanks the body has', () => {
    const out = cleanVariableDefaults({ '1': first, '2': first, '3': { type: 'nope' }, x: first, '4': { type: 'field' } }, 'a {{1}} b {{3}} c {{4}}')
    expect(out).toEqual({ '1': first })
  })
  it('is empty for anything that is not an object', () => {
    expect(cleanVariableDefaults(null, '{{1}}')).toEqual({})
    expect(cleanVariableDefaults([first], '{{1}}')).toEqual({})
  })
})

describe('cleanMapping', () => {
  it('cleans each type and drops what is not allowed', () => {
    expect(cleanMapping({ type: 'static', value: ' 12 ', evil: 1 })).toEqual({ type: 'static', value: '12' })
    expect(cleanMapping({ type: 'datetime', value: 'date_in', days: 9999 })).toEqual({ type: 'datetime', value: 'date_in', days: 365 })
    expect(cleanMapping({ type: 'datetime', value: 'nope' })).toBeNull()
    expect(cleanMapping({ type: 'business', value: 'teammate', fallback: 'us' })).toEqual({ type: 'business', value: 'teammate', fallback: 'us' })
    expect(cleanMapping({ type: 'rotate', value: 'turns', options: ['a', 'b'] })).toEqual({ type: 'rotate', value: 'turns', options: ['a', 'b'] })
    expect(cleanMapping('x')).toBeNull()
  })
})

describe('labels and samples', () => {
  it('names a choice for the list', () => {
    expect(mappingLabel(first, refs)).toBe('First name')
    expect(mappingLabel({ type: 'custom_field', value: 'f1' }, refs)).toBe('Course')
    expect(mappingLabel({ type: 'static', value: '123456' }, refs)).toBe('123456')
    expect(mappingLabel(undefined, refs)).toBe('')
  })
  it('gives Meta an example from the choice', () => {
    expect(sampleFor(first, refs)).toBe('Amina Wanjiru'.split(' ')[0])
    expect(sampleFor({ type: 'static', value: '123456' }, refs)).toBe('123456')
    expect(sampleFor({ type: 'custom_field', value: 'f1', fallback: 'Rust' }, refs)).toBe('Rust')
  })
  it('lists the blanks in a body', () => {
    expect(blanksIn('a {{2}} {{1}} {{2}}')).toEqual(['2', '1'])
  })
})
