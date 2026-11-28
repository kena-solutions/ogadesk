// What the in-app assistant may do = what the signed-in person may do. The assistant acts through a managed API key
// (see managed-key.ts) whose scopes are derived from the person's workspace role on every session, so the same
// scope checks, plan gates and rate limits that protect the public API protect the assistant. Pure, no I/O.
import { BUILDER_SCOPES, FULL_SCOPES, READ_SCOPES } from '@/lib/api-keys/presets'
import type { ApiScope } from '@/lib/api-keys/scopes'
import type { AccountRole } from '@/lib/auth/roles'

// Mirrors the dashboard's own role rules (src/lib/auth/roles.ts): agents run conversations, forms, automations, flows,
// pipelines and broadcasts; admins also manage AI agents, templates, custom fields, webhooks and the team.
const AGENT_EXTRA: ApiScope[] = [
  'pipelines:write', 'automations:write', 'flows:write', 'tables:write', 'segments:write', 'forms:manage',
  'contacts:write', 'conversations:write', 'messages:send', 'broadcasts:send',
]

/** Never granted to the assistant, whatever the role: minting keys, creating other workspaces. */
const NEVER: ApiScope[] = ['keys:manage', 'workspaces:manage']

export function assistantScopesForRole(role: AccountRole): ApiScope[] {
  const scopes: ApiScope[] =
    role === 'viewer' ? [...READ_SCOPES]
      : role === 'agent' ? [...READ_SCOPES, ...AGENT_EXTRA]
        : [...new Set<ApiScope>([...BUILDER_SCOPES, ...FULL_SCOPES])]
  return scopes.filter((s) => !NEVER.includes(s))
}

/** Same set regardless of order (used to decide whether the stored key's scopes drifted). */
export function sameScopes(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && b.every((s) => a.includes(s))
}
