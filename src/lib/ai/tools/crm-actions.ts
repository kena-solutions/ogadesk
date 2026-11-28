// Client-safe description of the built-in CRM actions (ids, who approves, how an agent's `actions` setting is read),
// shared by the server (tools/crm.ts) and the agent editor. No server imports here.
import { isFeatureEnabled, type FeatureId } from '@/lib/features/use-cases'

export const CRM_ACTION_IDS = ['tag_contact', 'save_contact_details', 'create_ticket', 'create_deal'] as const
export type CrmActionId = (typeof CRM_ACTION_IDS)[number]

export type AgentActions = Partial<Record<CrmActionId, { enabled?: boolean; tag_ids?: string[] }>>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_TAGS_LISTED = 60

interface ActionMeta {
  /** Name the model calls. */
  tool: string
  title: string
  /** 'ask' = a teammate approves before it runs (in live replies). */
  approval: 'auto' | 'ask'
  /** Hidden for workspaces whose use cases don't include it. */
  feature?: FeatureId
}
export const CRM_ACTIONS: Record<CrmActionId, ActionMeta> = {
  tag_contact: { tool: 'tag_customer', title: 'Tag the customer', approval: 'auto' },
  save_contact_details: { tool: 'save_customer_details', title: 'Save contact details', approval: 'auto' },
  create_ticket: { tool: 'create_ticket', title: 'Open a ticket', approval: 'ask', feature: 'action.createTicket' },
  create_deal: { tool: 'create_deal', title: 'Create a deal', approval: 'ask', feature: 'action.createDeal' },
}

/** Clean an `actions` body: known actions only, tag ids as UUIDs. null = defaults (everything on). */
export function parseActions(input: unknown): AgentActions | null {
  if (!input || typeof input !== 'object') return null
  const b = input as Record<string, unknown>
  const out: AgentActions = {}
  for (const id of CRM_ACTION_IDS) {
    const v = b[id]
    if (!v || typeof v !== 'object') continue
    const o = v as Record<string, unknown>
    const entry: { enabled?: boolean; tag_ids?: string[] } = {}
    if (typeof o.enabled === 'boolean') entry.enabled = o.enabled
    if (id === 'tag_contact' && Array.isArray(o.tag_ids)) {
      const ids = o.tag_ids.filter((t): t is string => typeof t === 'string' && UUID_RE.test(t))
      if (ids.length > 0) entry.tag_ids = Array.from(new Set(ids)).slice(0, 100)
    }
    if (Object.keys(entry).length > 0) out[id] = entry
  }
  return Object.keys(out).length > 0 ? out : null
}

/** The actions on for an agent in a workspace: on unless switched off, and only those the workspace's use cases want. */
export function enabledActions(actions: AgentActions | null | undefined, useCases: readonly string[] | null | undefined): CrmActionId[] {
  return CRM_ACTION_IDS.filter((id) => actions?.[id]?.enabled !== false && isFeatureEnabled(CRM_ACTIONS[id].feature, useCases))
}

