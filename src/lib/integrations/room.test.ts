import { beforeEach, describe, expect, it, vi } from 'vitest'

const within = vi.fn(async () => {})
vi.mock('@/lib/billing/entitlements', () => ({ assertFeature: vi.fn(async () => {}), assertWithinLimit: (...a: unknown[]) => (within as (...x: unknown[]) => Promise<void>)(...a) }))
vi.mock('@/lib/whatsapp/encryption', () => ({ encrypt: (s: string) => s, decrypt: (s: string) => s }))

import { assertIntegrationRoom } from './manage'

// A client whose count query records its filters and answers with `count`.
function db(count: number | null) {
  const calls: string[] = []
  const q: Record<string, unknown> = {}
  q.select = () => q
  q.eq = (c: string, v: unknown) => (calls.push(`eq:${c}=${String(v)}`), q)
  q.is = (c: string, v: unknown) => (calls.push(`is:${c}=${String(v)}`), q)
  q.then = (r: (x: { count: number | null }) => unknown) => r({ count })
  return { client: { from: () => q } as never, calls }
}

describe('assertIntegrationRoom', () => {
  beforeEach(() => within.mockClear())

  it('counts every connected, non-archived integration of the workspace, whatever its kind', async () => {
    const { client, calls } = db(3)
    await assertIntegrationRoom(client, 'acc1')
    expect(calls).toEqual(['eq:account_id=acc1', 'eq:status=connected', 'is:plan_archived_at=null'])
    expect(calls.some((c) => c.includes('kind'))).toBe(false)
    expect(within).toHaveBeenCalledWith(expect.anything(), 'acc1', 'integrations_max', 3)
  })

  it('passes zero when the count is missing', async () => {
    await assertIntegrationRoom(db(null).client, 'acc1')
    expect(within).toHaveBeenCalledWith(expect.anything(), 'acc1', 'integrations_max', 0)
  })

  it('lets the plan limit error through', async () => {
    within.mockRejectedValueOnce(new Error('plan_limit'))
    await expect(assertIntegrationRoom(db(3).client, 'acc1')).rejects.toThrow('plan_limit')
  })
})
