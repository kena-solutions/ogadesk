import { describe, expect, it } from 'vitest'

import { hashMapped } from './people-api'
import { mappedFromContact, pullDecision } from './sync'

describe('pullDecision', () => {
  const base = { googleUpdated: '2026-12-02T10:00:00Z', contactUpdated: '2026-12-01T10:00:00Z' }
  it('ignores a Google change that did not touch the synced fields', () => {
    expect(pullDecision({ linkHash: 'a', googleHash: 'a', contactHash: 'b', ...base })).toBe('skip')
  })
  it('does nothing when both sides already agree', () => {
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'b', ...base })).toBe('skip')
  })
  it('applies Google when only Google changed', () => {
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'a', ...base })).toBe('apply-google')
  })
  it('lets the most recent edit win when both changed', () => {
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'c', ...base })).toBe('apply-google')
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'c', googleUpdated: '2026-11-30T10:00:00Z', contactUpdated: '2026-12-01T10:00:00Z' })).toBe('keep-ours')
    expect(pullDecision({ linkHash: 'a', googleHash: 'b', contactHash: 'c', googleUpdated: null, contactUpdated: '2026-12-01T10:00:00Z' })).toBe('keep-ours')
  })
})

describe('mappedFromContact', () => {
  it('treats a name that is just the phone number as no name', () => {
    expect(mappedFromContact({ phone: '2348012345678', name: '2348012345678', email: null, company: null }).name).toBe('')
    expect(mappedFromContact({ phone: '2348012345678', name: '+234 801 234 5678', email: null, company: null }).name).toBe('')
  })
  it('keeps real names and lowercases the email', () => {
    expect(mappedFromContact({ phone: '1', name: ' Ada ', email: 'A@X.com', company: ' Acme ' })).toEqual({ name: 'Ada', phone: '1', email: 'a@x.com', company: 'Acme' })
  })
  it('gives the same fingerprint as the matching Google data, so nothing is re-sent', async () => {
    const ours = await hashMapped(mappedFromContact({ phone: '2348012345678', name: 'Ada', email: 'a@x.com', company: null }))
    const theirs = await hashMapped({ name: 'Ada', phone: '+2348012345678', email: 'a@x.com', company: '' })
    expect(ours).toBe(theirs)
  })
})
