// What a person can hand to a connected AI app, by role. The app never gets more than the person has (assistantScopesForRole
// already withholds key management and creating workspaces), and the person picks how much of it to share.
import { BUILDER_SCOPES, FULL_SCOPES, READ_SCOPES } from '@/lib/api-keys/presets'
import type { ApiScope } from '@/lib/api-keys/scopes'
import { assistantScopesForRole } from '@/lib/assistant/scopes'
import type { AccountRole } from '@/lib/auth/roles'

export type ConsentPreset = 'read' | 'builder' | 'full'
const PRESETS: Record<ConsentPreset, ApiScope[]> = { read: READ_SCOPES, builder: BUILDER_SCOPES, full: FULL_SCOPES }

export const isConsentPreset = (v: unknown): v is ConsentPreset => v === 'read' || v === 'builder' || v === 'full'

export function consentScopes(preset: ConsentPreset, role: AccountRole): ApiScope[] {
  const allowed = new Set(assistantScopesForRole(role))
  return PRESETS[preset].filter((s) => allowed.has(s))
}

/** Presets that would actually differ for this role, smallest first. */
export function availablePresets(role: AccountRole): ConsentPreset[] {
  const out: ConsentPreset[] = ['read']
  const sizes = new Set<number>([consentScopes('read', role).length])
  for (const p of ['builder', 'full'] as const) {
    const n = consentScopes(p, role).length
    if (!sizes.has(n)) { sizes.add(n); out.push(p) }
  }
  return out
}
