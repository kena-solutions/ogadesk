// A history of an agent's setup so a change can be undone. A version is the setup *before* a change; the app writes
// one whenever the fields below change (see updateAgent / setAgentKnowledge in service.ts) and restoring one goes
// through the same functions, so a restore is itself undoable.
import type { SupabaseClient } from '@supabase/supabase-js'

/** The agent fields a version keeps (and a restore puts back). Not on/off, default, priority or tools. */
export const VERSION_FIELDS = [
  'name', 'description', 'system_prompt', 'model',
  'persona_gender', 'persona_tone', 'persona_behaviour', 'persona_avoid', 'persona_never',
  'reply_mode', 'auto_reply_max_per_conversation', 'monthly_token_cap', 'knowledge_mode', 'channels', 'routing', 'router',
] as const
export type VersionField = (typeof VERSION_FIELDS)[number]

export type AgentSnapshot = Partial<Record<VersionField, unknown>> & {
  /** Library sources linked (meaningful when knowledge_mode is 'selected'). */
  source_ids?: string[]
}

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** True when applying `changes` to `current` would change at least one versioned field. */
export function changesVersionedFields(current: Record<string, unknown>, changes: Record<string, unknown>): boolean {
  return VERSION_FIELDS.some((k) => k in changes && !sameValue(current[k], changes[k]))
}

export function pickSnapshot(row: Record<string, unknown>, sourceIds: string[]): AgentSnapshot {
  const snap: AgentSnapshot = {}
  for (const k of VERSION_FIELDS) snap[k] = row[k] ?? null
  snap.source_ids = sourceIds
  return snap
}

/** The versioned fields that differ between two setups (for "what changed"). */
export function diffFields(before: AgentSnapshot, after: AgentSnapshot): (VersionField | 'source_ids')[] {
  const out: (VersionField | 'source_ids')[] = []
  for (const k of VERSION_FIELDS) if (!sameValue(before[k], after[k])) out.push(k)
  const a = [...(before.source_ids ?? [])].sort()
  const b = [...(after.source_ids ?? [])].sort()
  if (before.knowledge_mode === 'selected' && after.knowledge_mode === 'selected' && !sameValue(a, b)) out.push('source_ids')
  return out
}

/** Store the agent's current setup as a version. Best effort: a failure here never blocks the edit. */
export async function saveVersion(
  db: SupabaseClient,
  accountId: string,
  agentId: string,
  row: Record<string, unknown>,
  sourceIds: string[],
  actorId?: string | null,
): Promise<void> {
  try {
    const { error } = await db.from('ai_agent_versions').insert({
      account_id: accountId,
      agent_id: agentId,
      snapshot: pickSnapshot(row, sourceIds),
      ...(actorId ? { created_by: actorId } : {}),
    })
    if (error) console.error('[ai versions] saving a version failed:', error.message)
  } catch (err) {
    console.error('[ai versions] saving a version failed:', err)
  }
}
