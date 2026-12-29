import { describe, expect, it, vi } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'
import type { SendTemplateStepConfig } from '@/types'
import { resolveTemplateValues } from './template-values'
import { validateStepsForActivation } from './validate'

const state = vi.hoisted(() => ({ row: null as Record<string, unknown> | null }))
vi.mock('@/lib/whatsapp/template-body', () => ({
  resolveTemplateRow: async () => ({ row: state.row, language: 'en_US', malformed: false }),
}))

const contact = { id: 'c1', name: 'Ada Obi', phone: '+234800', email: null }
const db = {
  from: (table: string) => {
    const b: Record<string, unknown> = {
      select: () => b,
      eq: () => b,
      maybeSingle: async () => ({ data: table === 'contacts' ? contact : { name: 'Kena', timezone: 'UTC' } }),
    }
    return b
  },
} as unknown as SupabaseClient

const run = (cfg: Partial<SendTemplateStepConfig>) =>
  resolveTemplateValues(db, {
    accountId: 'a',
    contactId: 'c1',
    cfg: { template_name: 'order', ...cfg },
    fill: (text) => text.replace('{{vars.order}}', 'A-12'),
  })

describe('resolveTemplateValues', () => {
  it('orders numbered body values as numbers and fills typed values', async () => {
    state.row = { body_text: Array.from({ length: 10 }, (_, i) => `{{${i + 1}}}`).join(' ') }
    const variable_mappings = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [String(i + 1), { type: 'static' as const, value: i === 9 ? '{{vars.order}}' : `v${i + 1}` }]),
    )
    const out = await run({ variable_mappings })
    expect(out.params).toEqual(['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8', 'v9', 'A-12'])
  })

  it('maps named variables, the header and link buttons from the contact', async () => {
    state.row = {
      body_text: 'Hi {{first}}, we have {{email}}',
      header_type: 'text',
      header_content: 'For {{who}}',
      buttons: [{ type: 'QUICK_REPLY', text: 'Ok' }, { type: 'URL', text: 'Track', url: 'https://x.test/{{1}}' }],
    }
    const out = await run({
      variable_mappings: {
        first: { type: 'field', value: 'first_name', fallback: 'there' },
        email: { type: 'field', value: 'email', fallback: 'no email' },
      },
      header_mapping: { type: 'field', value: 'name' },
      button_mappings: { '1': { type: 'field', value: 'phone' } },
    })
    expect(out).toEqual({ params: ['no email', 'Ada'], headerText: 'Ada Obi', buttonParams: { 1: '+234800' } })
  })

  it('names the variable that has no value', async () => {
    state.row = { body_text: 'Hi {{1}} {{2}}' }
    await expect(run({ variable_mappings: { '1': { type: 'field', value: 'email' } } })).rejects.toThrow('No value for {{1}}')
    await expect(run({ variable_mappings: { '1': { type: 'static', value: 'x' } } })).rejects.toThrow('No value for {{2}}')
  })
})

describe('activation checks', () => {
  it('rejects an unfilled template variable and an empty tag list', () => {
    const issues = validateStepsForActivation([
      { step_type: 'send_template', step_config: { template_name: 'order', variable_mappings: { '1': { type: 'static', value: '' } } } },
      { step_type: 'add_tag', step_config: { tag_ids: [] } },
      { step_type: 'remove_tag', step_config: { tag_ids: ['t1', 't2'] } },
    ])
    expect(issues.map((i) => i.path)).toEqual(['steps[0].variable_mappings', 'steps[1].tag_id'])
    expect(issues[0].message).toContain('{{1}}')
  })
})
