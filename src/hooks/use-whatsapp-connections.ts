'use client'

import { useEffect, useState } from 'react'

// The workspace's WhatsApp numbers, for pickers and filters (Templates, Inbox). Cached in memory for a few minutes and
// shared by every component that asks, so opening the inbox or switching tabs never refetches the list each time.
// Call invalidateWhatsAppConnections() after a number is connected or removed.

export interface WhatsAppConnection {
  id: string
  label: string | null
  display_phone_number: string | null
  verified_name: string | null
  phone_number_id: string
  status: string
}

const TTL_MS = 5 * 60_000
let cache: { at: number; list: WhatsAppConnection[] } | null = null
let inflight: Promise<WhatsAppConnection[]> | null = null
const listeners = new Set<() => void>()

export function invalidateWhatsAppConnections(): void {
  cache = null
  listeners.forEach((fn) => fn())
}

async function load(): Promise<WhatsAppConnection[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.list
  if (!inflight) {
    inflight = fetch('/api/whatsapp/connections')
      .then((r) => (r.ok ? r.json() : { connections: [] }))
      .then((b: { connections?: WhatsAppConnection[] }) => {
        const list = b.connections ?? []
        cache = { at: Date.now(), list }
        return list
      })
      .catch(() => [] as WhatsAppConnection[])
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}

/** What a person calls this number: its label, business name or phone. */
export function connectionName(c: Pick<WhatsAppConnection, 'label' | 'verified_name' | 'display_phone_number' | 'phone_number_id'>): string {
  return c.label || c.verified_name || c.display_phone_number || c.phone_number_id
}

/**
 * `connections` is the full list; `multiple` is true only with two or more numbers, which is when number pickers and
 * filters should show at all (with one number the UI stays exactly as it was).
 */
export function useWhatsAppConnections(): { connections: WhatsAppConnection[]; multiple: boolean; loaded: boolean } {
  const [list, setList] = useState<WhatsAppConnection[]>(() => cache?.list ?? [])
  const [loaded, setLoaded] = useState(!!cache)
  useEffect(() => {
    let alive = true
    const run = () =>
      load().then((l) => {
        if (!alive) return
        setList(l)
        setLoaded(true)
      })
    void run()
    listeners.add(run)
    return () => {
      alive = false
      listeners.delete(run)
    }
  }, [])
  return { connections: list, multiple: list.length > 1, loaded }
}
