import { describe, expect, it } from 'vitest'

import { API_SCOPES } from '@/lib/api-keys/scopes'
import { assistantScopesForRole, sameScopes } from './scopes'

describe('assistantScopesForRole', () => {
  it('a viewer only ever reads', () => {
    const s = assistantScopesForRole('viewer')
    expect(s.length).toBeGreaterThan(5)
    expect(s.every((x) => x.endsWith(':read'))).toBe(true)
  })

  it('an agent works conversations, forms and broadcasts but cannot manage AI agents, templates or the team', () => {
    const s = assistantScopesForRole('agent')
    expect(s).toEqual(expect.arrayContaining(['messages:send', 'forms:manage', 'broadcasts:send', 'automations:write']))
    expect(s).not.toEqual(expect.arrayContaining(['ai:write']))
    for (const no of ['ai:write', 'templates:write', 'workspace:manage', 'webhooks:manage', 'fields:write']) expect(s).not.toContain(no)
  })

  it('admins and owners get the full builder + operations set, never keys or other workspaces', () => {
    for (const role of ['admin', 'owner'] as const) {
      const s = assistantScopesForRole(role)
      expect(s).toEqual(expect.arrayContaining(['ai:write', 'templates:write', 'workspace:manage', 'webhooks:manage']))
      expect(s).not.toContain('keys:manage')
      expect(s).not.toContain('workspaces:manage')
    }
  })

  it('only returns known scopes, with no duplicates', () => {
    for (const role of ['viewer', 'agent', 'admin', 'owner'] as const) {
      const s = assistantScopesForRole(role)
      expect(new Set(s).size).toBe(s.length)
      expect(s.every((x) => (API_SCOPES as readonly string[]).includes(x))).toBe(true)
    }
  })

  it('sameScopes ignores order', () => {
    expect(sameScopes(['a', 'b'], ['b', 'a'])).toBe(true)
    expect(sameScopes(['a'], ['a', 'b'])).toBe(false)
  })
})
