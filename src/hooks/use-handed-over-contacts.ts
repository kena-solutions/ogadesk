'use client'

import { useEffect } from 'react'

import { BROADCAST_CONTACTS_KEY } from '@/lib/contacts/bulk'

/**
 * "Send broadcast" in the Contacts bulk bar stores the chosen contact ids in sessionStorage and opens a campaign
 * wizard with ?audience=contacts. Call this in a wizard to pick them up once (the key is cleared as it is read).
 */
export function useHandedOverContacts(onIds: (ids: string[]) => void): void {
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('audience') !== 'contacts') return
    try {
      const raw = window.sessionStorage.getItem(BROADCAST_CONTACTS_KEY)
      window.sessionStorage.removeItem(BROADCAST_CONTACTS_KEY)
      const ids: unknown = raw ? JSON.parse(raw) : null
      if (Array.isArray(ids) && ids.length > 0) onIds(ids.filter((x): x is string => typeof x === 'string'))
    } catch {
      /* nothing was handed over: keep the default audience */
    }
    // Read once, when the wizard opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
