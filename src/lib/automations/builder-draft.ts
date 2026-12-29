// Moving between the builder's canvas and the shapes the server speaks: what is sent to the AI, how its draft
// lands back on the canvas, and telling whether a saved automation changed elsewhere. Pure.

import type { BuilderInitial, BuilderStep } from '@/components/automations/automation-builder'
import type { AutomationStepType, AutomationTriggerType } from '@/types'
import type { AutomationDraft, DraftStep } from './ai-builder'

/** The canvas as the AI sees it: a step's client id is its "id". */
export function toDraft(state: BuilderInitial): AutomationDraft {
  const steps = (list: BuilderStep[]): DraftStep[] =>
    list.map((s) => ({
      id: s.cid,
      step_type: s.step_type,
      step_config: s.step_config,
      ...(s.branches ? { branches: { yes: steps(s.branches.yes), no: steps(s.branches.no) } } : {}),
    }))
  return {
    name: state.name,
    description: state.description,
    trigger_type: state.trigger_type,
    trigger_config: state.trigger_config,
    steps: steps(state.steps),
  }
}

/**
 * The AI's draft on the canvas. A step it kept keeps its ids (so waiting runs carry on after saving); anything
 * else is new. Whether the automation is on is never changed.
 */
export function applyDraft(state: BuilderInitial, draft: AutomationDraft, newIds: () => { cid: string; id?: string }): BuilderInitial {
  const before = new Map<string, BuilderStep>()
  const index = (list: BuilderStep[]) => {
    for (const s of list) {
      before.set(s.cid, s)
      index([...(s.branches?.yes ?? []), ...(s.branches?.no ?? [])])
    }
  }
  index(state.steps)

  const used = new Set<string>()
  const steps = (list: DraftStep[]): BuilderStep[] =>
    list.map((d) => {
      const old = d.id && !used.has(d.id) ? before.get(d.id) : undefined
      const keep = old?.step_type === d.step_type ? old : undefined
      if (keep) used.add(keep.cid)
      return {
        ...(keep ? { cid: keep.cid, id: keep.id } : newIds()),
        step_type: d.step_type as AutomationStepType,
        step_config: d.step_config,
        branches: d.step_type === 'condition' ? { yes: steps(d.branches?.yes ?? []), no: steps(d.branches?.no ?? []) } : undefined,
      }
    })

  return {
    ...state,
    name: draft.name,
    description: draft.description,
    trigger_type: draft.trigger_type as AutomationTriggerType,
    trigger_config: draft.trigger_config,
    steps: steps(draft.steps),
  }
}

/** Equal for two copies of an automation that would save the same thing. */
export function fingerprint(a: BuilderInitial): string {
  const steps = (list: BuilderStep[]): unknown[] =>
    list.map((s) => [s.id ?? null, s.step_type, s.step_config, s.branches ? [steps(s.branches.yes), steps(s.branches.no)] : null])
  return JSON.stringify([a.name, a.description, a.trigger_type, a.trigger_config, a.is_active, steps(a.steps)])
}
