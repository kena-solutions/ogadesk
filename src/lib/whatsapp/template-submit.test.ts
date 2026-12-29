import { describe, expect, it } from 'vitest'

import { buildTemplateRow } from './template-submit'

const extras = { status: 'DRAFT', metaTemplateId: null, submissionError: null, whatsappConfigId: null }
const base = { name: 'order_update', category: 'Utility' as const, language: 'en_US', body_text: 'Hi {{1}}, order {{2}} shipped' }

describe('buildTemplateRow variable_defaults', () => {
  it('saves the choices for blanks in the body and drops the rest', () => {
    const row = buildTemplateRow('acc', { ...base, variable_defaults: { '1': { type: 'field', value: 'first_name', fallback: 'there' }, '2': { type: 'static', value: 'A1' }, '3': { type: 'static', value: 'x' }, bad: 5 } }, extras)
    expect(row.variable_defaults).toEqual({ '1': { type: 'field', value: 'first_name', fallback: 'there' }, '2': { type: 'static', value: 'A1' } })
  })
  it('saves an empty object when none were chosen', () => {
    expect(buildTemplateRow('acc', base, extras).variable_defaults).toEqual({})
  })
})
