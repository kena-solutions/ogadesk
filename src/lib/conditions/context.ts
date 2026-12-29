// What an automation can offer a condition: the buttons sent before it, and why a rule may never match.

import { channelsFor, triggerChannels } from '@/lib/automations/trigger-config'
import type { FilterGroup } from '@/lib/segments/types'
import type { AutomationTriggerType } from '@/types'
import { ANSWER_PREFIX, allRules } from './fields'

export interface StepNode {
  cid: string
  step_type: string
  step_config: Record<string, unknown>
  branches?: { yes: StepNode[]; no: StepNode[] }
}

/** Steps in the order they are written, branches included. */
export function flatten(steps: StepNode[]): StepNode[] {
  return steps.flatMap((s) => [s, ...flatten([...(s.branches?.yes ?? []), ...(s.branches?.no ?? [])])])
}

interface Choice {
  id?: string
  title?: string
}

/** The buttons and list rows of the send steps before `cid`, plus the replies the trigger waits for. */
export function replyChoices(steps: StepNode[], cid: string, triggerConfig: Record<string, unknown>): { value: string; label: string }[] {
  const all = flatten(steps)
  const at = all.findIndex((s) => s.cid === cid)
  const choices = new Map<string, string>()
  for (const step of at < 0 ? all : all.slice(0, at)) {
    if (step.step_type !== 'send_buttons' && step.step_type !== 'send_list') continue
    const cfg = step.step_config as { buttons?: Choice[]; sections?: { rows?: Choice[] }[] }
    for (const c of [...(cfg.buttons ?? []), ...(cfg.sections ?? []).flatMap((s) => s.rows ?? [])]) {
      if (c.id) choices.set(c.id, c.title || c.id)
    }
  }
  for (const id of (triggerConfig.reply_ids as string[] | undefined) ?? []) if (!choices.has(id)) choices.set(id, id)
  return [...choices].map(([value, label]) => ({ value, label }))
}

const MESSAGE_TRIGGERS: AutomationTriggerType[] = ['new_message_received', 'first_inbound_message', 'keyword_match', 'interactive_reply']

/** Message keys (under Conditions) for rules this trigger can never satisfy. */
export function conditionWarnings(filter: FilterGroup, type: AutomationTriggerType, config: Record<string, unknown>): string[] {
  const fields = allRules(filter).map((r) => r.field)
  const out: string[] = []
  const messages = MESSAGE_TRIGGERS.includes(type)
  if (!messages && fields.includes('msg.text')) out.push('warnMessage')
  if (fields.includes('msg.subject') && !(messages && channelsFor(type).includes('email') && triggerChannels(config).includes('email'))) out.push('warnSubject')
  if (type !== 'form_submitted' && fields.some((f) => f.startsWith(ANSWER_PREFIX))) out.push('warnAnswer')
  return out
}
