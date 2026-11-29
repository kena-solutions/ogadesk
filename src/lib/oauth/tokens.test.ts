import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { memberRole, randomToken, sha256 } from './tokens'

const fake = (row: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) }) }) as unknown as SupabaseClient

describe('memberRole', () => {
  it('returns the member’s role', async () => {
    expect(await memberRole(fake({ account_role: 'admin', expires_at: null, read_only: false }), 'a', 'u')).toBe('admin')
  })
  it('is null for someone who left or an unknown role', async () => {
    expect(await memberRole(fake(null), 'a', 'u')).toBeNull()
    expect(await memberRole(fake({ account_role: 'root' }), 'a', 'u')).toBeNull()
  })
  it('treats an expired temporary member as gone and a read-only member as a viewer', async () => {
    expect(await memberRole(fake({ account_role: 'admin', expires_at: new Date(Date.now() - 1000).toISOString(), read_only: false }), 'a', 'u')).toBeNull()
    expect(await memberRole(fake({ account_role: 'admin', expires_at: new Date(Date.now() + 60000).toISOString(), read_only: true }), 'a', 'u')).toBe('viewer')
  })
})

describe('token helpers', () => {
  it('hashes deterministically and issues distinct prefixed secrets', () => {
    expect(sha256('x')).toBe(sha256('x'))
    expect(sha256('x')).not.toBe(sha256('y'))
    const a = randomToken('wacrm_rt_'), b = randomToken('wacrm_rt_')
    expect(a.startsWith('wacrm_rt_')).toBe(true)
    expect(a).not.toBe(b)
    expect(a.length).toBeGreaterThan(40)
  })
})
