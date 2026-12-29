import { describe, expect, it } from 'vitest'

import { applyDraft, fingerprint, toDraft } from './builder-draft'
import { editAutomation, readDraft, type AutomationDraft } from './ai-builder'
import type { AutomationOptions } from './options'
import type { BuilderInitial } from '@/components/automations/automation-builder'

const options: AutomationOptions = {
  tags: [{ id: 'tag-1', name: 'Lead' }],
  team: [{ id: 'user-1', name: 'Ada' }],
  pipelines: [{ id: 'pipe-1', name: 'Sales', stages: [{ id: 'stage-1', name: 'New' }] }],
  custom_fields: [],
  segments: [],
  forms: [],
  ai_agents: [],
  whatsapp_templates: [{ name: 'hello', language: 'en_GB', body: 'Hi' }],
  whatsapp_numbers: [],
  email_templates: [{ id: 'et-1', name: 'Welcome' }],
  email_senders: [{ id: 'box-1', kind: 'mailbox', name: 'hi@example.com' }],
  sms_templates: [],
  sms_senders: [],
}

const empty: AutomationDraft = { name: '', description: '', trigger_type: 'new_message_received', trigger_config: {}, steps: [] }
const read = (answer: object, current = empty) => readDraft(JSON.stringify(answer), current, options, 'Africa/Lagos')!

describe('reading the AI answer', () => {
  it('turns names into ids and settles template language and sender kind', () => {
    const { draft, unknown } = read({
      reply: 'Done',
      trigger_type: 'tag_added',
      trigger_config: { tag_ids: ['lead'] },
      steps: [
        { step_type: 'send_template', step_config: { template_name: 'hello' } },
        { step_type: 'send_email', step_config: { template_id: 'Welcome', email_sender_id: 'box-1' } },
        { step_type: 'create_deal', step_config: { pipeline_id: 'Sales', stage_id: 'New', title: 'Deal' } },
      ],
    })
    expect(unknown).toEqual([])
    expect(draft!.trigger_config).toEqual({ tag_ids: ['tag-1'] })
    expect(draft!.steps.map((s) => s.step_config)).toEqual([
      { template_name: 'hello', language: 'en_GB' },
      { template_id: 'et-1', mailbox_id: 'box-1' },
      { pipeline_id: 'pipe-1', stage_id: 'stage-1', title: 'Deal' },
    ])
  })

  it('empties what the workspace does not have and drops made-up step types', () => {
    const { draft, unknown } = read({
      trigger_type: 'new_message_received',
      steps: [
        { step_type: 'add_tag', step_config: { tag_ids: ['VIP'] } },
        { step_type: 'launch_rocket', step_config: {} },
        { step_type: 'condition', step_config: { filter: { op: 'or', rules: [{ field: 'tags', operator: 'has_any', value: ['Lead', 'nope'] }] } }, branches: { yes: [{ step_type: 'close_conversation' }] } },
      ],
    })
    expect(draft!.steps.map((s) => s.step_type)).toEqual(['add_tag', 'condition'])
    expect(draft!.steps[0].step_config).toEqual({ tag_ids: [] })
    expect(draft!.steps[1].step_config).toEqual({ filter: { version: 1, op: 'or', rules: [{ field: 'tags', operator: 'has_any', value: ['tag-1'] }] } })
    expect(draft!.steps[1].branches).toEqual({ yes: [{ step_type: 'close_conversation', step_config: {} }], no: [] })
    expect(unknown).toHaveLength(3)
  })

  it('leaves untouched settings alone, old shapes and unlisted templates included', () => {
    const current = {
      ...empty,
      steps: [
        { id: 'a', step_type: 'condition', step_config: { subject: 'message_content', value: 'hi' }, branches: { yes: [], no: [] } },
        { id: 'b', step_type: 'send_email', step_config: { template_id: 'on-hold' } },
      ],
    }
    const { draft, unknown } = read({ trigger_type: 'new_message_received', steps: current.steps }, current)
    expect(unknown).toEqual([])
    expect(draft!.steps).toEqual(current.steps)
  })

  it('keeps the canvas when the model only replies, and keeps steps it left out', () => {
    expect(read({ reply: 'Which tag?' }).draft).toBeNull()
    const current = { ...empty, steps: [{ id: 'a', step_type: 'close_conversation', step_config: {} }] }
    expect(read({ trigger_type: 'first_inbound_message' }, current).draft!.steps).toEqual(current.steps)
    expect(readDraft('sorry', empty, options, 'UTC')).toBeNull()
    expect(readDraft('{"trigger_type":"on_full_moon","steps":[]}', empty, options, 'UTC')).toBeNull()
  })
})

describe('editAutomation', () => {
  it('asks once more with the problems, and returns the better answer', async () => {
    const asked: string[] = []
    const answers = [
      { reply: 'first', trigger_type: 'new_message_received', steps: [{ step_type: 'add_tag', step_config: { tag_ids: ['VIP'] } }] },
      { reply: 'second', trigger_type: 'new_message_received', steps: [{ step_type: 'add_tag', step_config: { tag_ids: ['tag-1'] } }] },
    ]
    const out = await editAutomation(async (_system, messages) => {
      asked.push(messages[messages.length - 1].content)
      return JSON.stringify(answers[asked.length - 1])
    }, { instruction: 'tag them', current: empty, options, timezone: 'UTC' })
    expect(asked[1]).toContain('The workspace has no tag "VIP"')
    expect(out.reply).toBe('second')
    expect(out.issues).toEqual([])
  })

  it('fails when nothing usable comes back', async () => {
    await expect(editAutomation(async () => 'no', { instruction: 'x', current: empty, options, timezone: 'UTC' })).rejects.toMatchObject({ code: 'ai_bad_output' })
  })
})

describe('putting a draft on the canvas', () => {
  const state: BuilderInitial = {
    id: 'auto-1', name: 'A', description: '', trigger_type: 'new_message_received', trigger_config: {}, is_active: true,
    steps: [{ cid: 'c1', id: 'db-1', step_type: 'wait', step_config: { amount: 1, unit: 'days' } }],
  }
  let n = 0
  const ids = () => ({ cid: `new-${++n}`, id: `uuid-${n}` })

  it('keeps the ids of kept steps, gives new ones to the rest and never switches anything on or off', () => {
    const draft = toDraft(state)
    expect(draft.steps[0].id).toBe('c1')
    const next = applyDraft(state, { ...draft, steps: [{ step_type: 'close_conversation', step_config: {} }, { ...draft.steps[0], step_config: { amount: 2, unit: 'days' } }, draft.steps[0]] }, ids)
    expect(next.steps.map((s) => s.id)).toEqual(['uuid-1', 'db-1', 'uuid-2'])
    expect(next.is_active).toBe(true)
    expect(next.id).toBe('auto-1')
  })

  it('a changed automation has another fingerprint, client ids do not count', () => {
    expect(fingerprint({ ...state, steps: [{ ...state.steps[0], cid: 'other' }] })).toBe(fingerprint(state))
    expect(fingerprint({ ...state, name: 'B' })).not.toBe(fingerprint(state))
  })
})
