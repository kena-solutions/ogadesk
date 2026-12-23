import { describe, expect, it } from 'vitest'

import { pickHandoffRecipients } from './handoff-notify'

describe('pickHandoffRecipients', () => {
  const base = { assignee: null, pool: [], ownerId: 'owner', adminIds: ['admin', 'owner'] }
  it('tells the assignee only', () => {
    expect(pickHandoffRecipients({ ...base, assignee: 'a', pool: ['p1'] })).toEqual(['a'])
  })
  it('tells the whole pool when nobody holds the chat', () => {
    expect(pickHandoffRecipients({ ...base, pool: ['p1', 'p2', 'p1'] })).toEqual(['p1', 'p2'])
  })
  it('falls back to the owner and admins, once each', () => {
    expect(pickHandoffRecipients(base)).toEqual(['owner', 'admin'])
  })
  it('is empty when there is nobody to tell', () => {
    expect(pickHandoffRecipients({ assignee: null, pool: [], ownerId: null, adminIds: [] })).toEqual([])
  })
})
