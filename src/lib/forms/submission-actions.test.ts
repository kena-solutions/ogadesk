import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ room: vi.fn(async (): Promise<number | null> => null), reprocess: vi.fn(async () => undefined) }))
vi.mock('@/lib/forms/release', () => ({ monthlyRoom: h.room }))
vi.mock('@/lib/forms/submit', () => ({ reprocessSubmission: h.reprocess }))
vi.mock('@/lib/contacts/block-write', () => ({ setContactBlocked: vi.fn() }))
vi.mock('@/lib/forms/public-config', () => ({ FORM_COLUMNS: '*' }))

import { applySubmissionAction } from './submission-actions'

const TAG = '11111111-1111-1111-1111-111111111111'
const update = vi.fn(() => ({ eq: () => ({ eq: async () => ({ error: null }) }) }))
const db = { from: () => ({ update }) } as never
const run = (sub: Record<string, unknown>) =>
  applySubmissionAction({ db, admin: db, accountId: 'a', userId: 'u', form: {} as never, sub: { id: 's', processing: null, ...sub } as never, action: 'accept', tagIds: [TAG, 'junk'] })

beforeEach(() => {
  vi.clearAllMocks()
  h.room.mockResolvedValue(null)
})

describe('accept a lead that did not qualify', () => {
  it('accepts it and runs the follow-up with the picked tags', async () => {
    const finish = await run({ outcome: 'blocked', reject_reason: 'not_qualified' })
    expect(update).toHaveBeenCalledWith({ outcome: 'accepted', reject_reason: null, processing: { extraTagIds: [TAG] } })
    await finish?.()
    expect(h.reprocess).toHaveBeenCalledOnce()
  })
  it('refuses other leads', async () => {
    await expect(run({ outcome: 'rejected', reject_reason: 'honeypot' })).rejects.toThrow()
    expect(update).not.toHaveBeenCalled()
  })
  it('respects the plan limit', async () => {
    h.room.mockResolvedValue(0)
    await expect(run({ outcome: 'blocked', reject_reason: 'not_qualified' })).rejects.toThrow(/no room/)
  })
})
