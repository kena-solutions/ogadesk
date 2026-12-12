import { describe, expect, it, vi } from 'vitest'

import { batchCreate, batchDelete, batchGet, batchUpdate, ensureGroup, hashMapped, listConnections, mapFromGoogle, PeopleError, toGoogleBody, updateTimeOf } from './people-api'

const reply = (status: number, body: unknown = {}) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
const call = (f: typeof fetch, i = 0) => (f as unknown as ReturnType<typeof vi.fn>).mock.calls[i] as [string, RequestInit]

describe('mapping', () => {
  it('reads name, canonical phone, lowercase email and company from a Google person', () => {
    const m = mapFromGoogle({ resourceName: 'people/1', names: [{ displayName: 'Ada Lovelace' }], phoneNumbers: [{ value: '0801 234 5678', canonicalForm: '+2348012345678' }], emailAddresses: [{ value: 'Ada@X.com' }], organizations: [{ name: 'Acme' }] })
    expect(m).toEqual({ name: 'Ada Lovelace', phone: '+2348012345678', email: 'ada@x.com', company: 'Acme' })
  })
  it('gives empty strings for missing fields', () => {
    expect(mapFromGoogle({ resourceName: 'people/2' })).toEqual({ name: '', phone: '', email: '', company: '' })
  })
  it('builds a Google body with only the fields that have a value, and a + on the phone', () => {
    expect(toGoogleBody({ name: 'Ada Lovelace', phone: '2348012345678', email: '', company: '' })).toEqual({
      names: [{ givenName: 'Ada', familyName: 'Lovelace' }],
      phoneNumbers: [{ value: '+2348012345678', type: 'mobile' }],
    })
  })
})

describe('hashMapped', () => {
  it('is the same for the same data however it is formatted, and differs when a field really changes', async () => {
    const a = await hashMapped({ name: 'Ada', phone: '+234 801 234 5678', email: 'A@x.com', company: 'Acme' })
    const b = await hashMapped({ name: ' ada ', phone: '2348012345678', email: 'a@x.com', company: 'ACME' })
    expect(a).toBe(b)
    expect(await hashMapped({ name: 'Ada', phone: '2348012345678', email: 'a@x.com', company: 'Other' })).not.toBe(a)
  })
})

describe('updateTimeOf', () => {
  it('returns the newest source update time', () => {
    expect(updateTimeOf({ resourceName: 'p', metadata: { sources: [{ updateTime: '2026-12-01T10:00:00Z' }] } })).toBe('2026-12-01T10:00:00Z')
    expect(updateTimeOf({ resourceName: 'p' })).toBeNull()
  })
})

describe('Google calls', () => {
  it('lists connections with the sync token and reports the next ones', async () => {
    const f = reply(200, { connections: [{ resourceName: 'people/1' }], nextSyncToken: 'tok2', totalPeople: 41 })
    const r = await listConnections('t', { syncToken: 'tok1' }, f)
    expect(call(f)[0]).toContain('syncToken=tok1')
    expect(call(f)[0]).toContain('requestSyncToken=true')
    expect(r).toEqual({ people: [{ resourceName: 'people/1' }], nextPageToken: null, nextSyncToken: 'tok2', total: 41 })
  })
  it('creates contacts in one batch and returns them in order', async () => {
    const f = reply(200, { createdPeople: [{ person: { resourceName: 'people/a', etag: 'e1' } }] })
    const made = await batchCreate('t', [{ names: [{ givenName: 'A' }] }], f)
    expect(call(f)[0]).toContain('people:batchCreateContacts')
    expect(made[0]!.resourceName).toBe('people/a')
  })
  it('skips the request when there is nothing to send', async () => {
    const f = reply(200)
    expect(await batchCreate('t', [], f)).toEqual([])
    expect(await batchUpdate('t', {}, f)).toEqual({})
    await batchDelete('t', [], f)
    expect(await batchGet('t', [], f)).toEqual({})
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0)
  })
  it('returns only the contacts Google still has when asking for fresh etags', async () => {
    const f = reply(200, { responses: [{ requestedResourceName: 'people/1', person: { resourceName: 'people/1', etag: 'x' } }, { requestedResourceName: 'people/2' }] })
    expect(Object.keys(await batchGet('t', ['people/1', 'people/2'], f))).toEqual(['people/1'])
  })
  it('finds the OgaDesk label by name (the list only returns the fields asked for) or creates it', async () => {
    const have = reply(200, { contactGroups: [{ resourceName: 'contactGroups/9', name: 'OgaDesk' }] })
    expect(await ensureGroup('t', have)).toBe('contactGroups/9')
    expect(call(have)[0]).toContain('groupFields=name%2CgroupType')
    const make = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 })).mockResolvedValueOnce(new Response(JSON.stringify({ resourceName: 'contactGroups/10' }), { status: 200 })) as unknown as typeof fetch
    expect(await ensureGroup('t', make)).toBe('contactGroups/10')
  })
  it('never mistakes a built-in group for the label, and reads every page of groups', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ contactGroups: [{ resourceName: 'contactGroups/myContacts', name: 'OgaDesk', groupType: 'SYSTEM_CONTACT_GROUP' }], nextPageToken: 'p2' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ contactGroups: [{ resourceName: 'contactGroups/77', name: 'OgaDesk', groupType: 'USER_CONTACT_GROUP' }] }), { status: 200 })) as unknown as typeof fetch
    expect(await ensureGroup('t', f)).toBe('contactGroups/77')
  })
  it('uses the existing label when Google says the name is already taken', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Contact group name already exists.' } }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ contactGroups: [{ resourceName: 'contactGroups/5', name: 'OgaDesk', groupType: 'USER_CONTACT_GROUP' }] }), { status: 200 })) as unknown as typeof fetch
    expect(await ensureGroup('t', f)).toBe('contactGroups/5')
  })
  it('turns an error reply into a PeopleError with the status', async () => {
    await expect(listConnections('t', {}, reply(403, { error: { message: 'People API has not been used' } }))).rejects.toMatchObject({ name: 'PeopleError', status: 403 })
    await expect(listConnections('t', {}, reply(403, { error: { message: 'People API has not been used' } }))).rejects.toBeInstanceOf(PeopleError)
  })
})
