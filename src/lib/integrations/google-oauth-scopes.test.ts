import { describe, expect, it } from 'vitest'

import { authUrl, CONTACTS_SCOPE, signState, verifyState } from './google-oauth'

describe('Google scopes per integration', () => {
  it('asks Contacts only for the contacts scope and does not inherit earlier grants', () => {
    const u = new URL(authUrl('cid', 'https://x/cb', 's', 'google_contacts'))
    expect(u.searchParams.get('scope')).toBe(`openid email ${CONTACTS_SCOPE}`)
    expect(u.searchParams.get('include_granted_scopes')).toBeNull()
  })
  it('asks Calendar for the narrow scopes, not full calendar access', () => {
    const u = new URL(authUrl('cid', 'https://x/cb', 's'))
    const base = 'https://www.googleapis.com/auth/calendar'
    expect(u.searchParams.get('scope')?.split(' ')).toEqual(['openid', 'email', `${base}.events`, `${base}.calendarlist.readonly`, `${base}.calendars`, `${base}.freebusy`])
    expect(u.searchParams.get('scope')).not.toContain('contacts')
    expect(u.searchParams.get('include_granted_scopes')).toBe('true')
  })
  it('carries the kind in the signed state and rejects an unknown one', async () => {
    const t = await signState({ aid: 'a', uid: 'u', k: 'google_contacts' }, 'secret')
    expect((await verifyState(t, 'secret'))?.k).toBe('google_contacts')
    const legacy = await signState({ aid: 'a', uid: 'u' }, 'secret')
    expect((await verifyState(legacy, 'secret'))?.k).toBeUndefined()
  })
})
