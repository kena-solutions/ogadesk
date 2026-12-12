// Client-side cache for the contact panel's Appointments / Payments sections, so they appear the instant a conversation
// opens instead of after two round trips (which integrations are connected, then that contact's records).
//
//   * The connected-integrations list is shared and kept for a few minutes.
//   * Each contact's records are kept in memory: the panel shows what is cached straight away and refreshes it in the
//     background; the inbox warms the cache for the first conversations and for a row you hover.
// Nothing is fetched at all while no calendar / payments integration is connected.

import type { Connected } from '@/components/inbox/integration-actions'
import type { ContactRecords } from '@/lib/integrations/contact-records'

const CONNECTED_TTL_MS = 5 * 60_000
const RECORDS_FRESH_MS = 30_000
const MAX_CONTACTS = 60

export const EMPTY_RECORDS: ContactRecords = { appointments: [], payments: [] }

let connected: { at: number; list: Connected[] } | null = null
let connectedInflight: Promise<Connected[]> | null = null
const records = new Map<string, { at: number; data: ContactRecords }>()
const recordsInflight = new Map<string, Promise<ContactRecords>>()

export function peekConnected(): Connected[] | null {
  return connected ? connected.list : null
}

export function loadConnected(): Promise<Connected[]> {
  if (connected && Date.now() - connected.at < CONNECTED_TTL_MS) return Promise.resolve(connected.list)
  if (!connectedInflight) {
    connectedInflight = fetch('/api/integrations/inbox-actions')
      .then((r) => (r.ok ? r.json() : { integrations: [] }))
      .then((j: { integrations?: Connected[] }) => {
        const list = j.integrations ?? []
        connected = { at: Date.now(), list }
        return list
      })
      .catch(() => connected?.list ?? [])
      .finally(() => {
        connectedInflight = null
      })
  }
  return connectedInflight
}

export function peekRecords(contactId: string): ContactRecords | null {
  return records.get(contactId)?.data ?? null
}

/** Fetch a contact's records. Reuses a fresh cached copy unless `force` (after the person changed something). */
export function loadRecords(contactId: string, force = false): Promise<ContactRecords> {
  const hit = records.get(contactId)
  if (!force && hit && Date.now() - hit.at < RECORDS_FRESH_MS) return Promise.resolve(hit.data)
  const running = recordsInflight.get(contactId)
  if (running) return running
  const p = fetch(`/api/integrations/contact-records?contact_id=${encodeURIComponent(contactId)}`)
    .then((r) => (r.ok ? (r.json() as Promise<ContactRecords>) : null))
    .then((j) => {
      if (!j) return hit?.data ?? EMPTY_RECORDS
      records.set(contactId, { at: Date.now(), data: j })
      // Keep memory bounded: drop the oldest contacts.
      if (records.size > MAX_CONTACTS) {
        const oldest = [...records.entries()].sort((a, b) => a[1].at - b[1].at)[0]
        if (oldest) records.delete(oldest[0])
      }
      return j
    })
    .catch(() => hit?.data ?? EMPTY_RECORDS)
    .finally(() => {
      recordsInflight.delete(contactId)
    })
  recordsInflight.set(contactId, p)
  return p
}

/** Warm the cache for these contacts, but only if an integration that shows records is connected. */
export async function prefetchRecords(contactIds: string[]): Promise<void> {
  const list = await loadConnected()
  if (list.length === 0) return
  for (const id of contactIds) void loadRecords(id)
}

export function invalidateRecords(contactId?: string): void {
  if (contactId) records.delete(contactId)
  else records.clear()
}

export function invalidateConnected(): void {
  connected = null
}
