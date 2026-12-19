import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { removeEmailDomain } from './domains'
import { PostShibaError, type PostShibaClient } from './postshiba'

/** `left` = domains the workspace still has after the delete. */
function fakeDb(left: number) {
  const deleted: string[] = []
  const db = {
    from: (table: string) => {
      let op = 'read'
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq']) q[m] = () => q
      q.delete = () => {
        op = 'delete'
        deleted.push(table)
        return q
      }
      q.maybeSingle = async () => ({ data: table === 'email_tenants' ? { postshiba_tenant_id: 't1' } : { postshiba_domain_id: 'd1', verified_at: null } })
      q.then = (resolve: (v: unknown) => void) => resolve(op === 'delete' ? { error: null } : { data: [], count: left, error: null })
      return q
    },
  } as unknown as SupabaseClient
  return { db, deleted }
}

const client = (over: Partial<PostShibaClient> = {}) => ({ deleteDomain: vi.fn(async () => {}), deleteTenant: vi.fn(async () => {}), ...over }) as unknown as PostShibaClient

describe('removing a domain', () => {
  it('removes the tenant with the last domain', async () => {
    const { db, deleted } = fakeDb(0)
    const c = client()
    await removeEmailDomain(db, c, 'a1', 'row')
    expect(c.deleteTenant).toHaveBeenCalledWith('t1')
    expect(deleted).toEqual(['email_sending_domains', 'email_tenants'])
  })

  it('keeps the tenant while other domains remain', async () => {
    const { db } = fakeDb(1)
    const c = client()
    await removeEmailDomain(db, c, 'a1', 'row')
    expect(c.deleteTenant).not.toHaveBeenCalled()
  })

  it('still removes the domain if the tenant cannot be deleted', async () => {
    const { db, deleted } = fakeDb(0)
    await removeEmailDomain(db, client({ deleteTenant: async () => Promise.reject(new PostShibaError('busy', 422)) }), 'a1', 'row')
    expect(deleted).toEqual(['email_sending_domains'])
  })
})
