'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { parseFormSettings } from '@/lib/forms/types'

// The workspace's live-chat widgets (support forms switched to live chat), for the inbox Channel filter. Cached in
// memory for a few minutes and shared, like useWhatsAppConnections.

export interface LiveChatWidget {
  id: string
  name: string
  status: string
}

const TTL_MS = 5 * 60_000
let cache: { at: number; list: LiveChatWidget[] } | null = null
let inflight: Promise<LiveChatWidget[]> | null = null

async function load(): Promise<LiveChatWidget[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.list
  if (!inflight) {
    inflight = (async () => {
      const { data } = await createClient()
        .from('forms')
        .select('id, name, status, settings')
        .eq('kind', 'support')
        .is('archived_at', null)
        .order('created_at', { ascending: true })
      const list = (data ?? [])
        .filter((f) => f.status !== 'draft' && parseFormSettings(f.settings).widget?.mode === 'live_chat')
        .map((f) => ({ id: f.id as string, name: f.name as string, status: f.status as string }))
        .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'))
      cache = { at: Date.now(), list }
      return list
    })()
      .catch(() => [] as LiveChatWidget[])
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}

export function useLiveChatWidgets(): { widgets: LiveChatWidget[]; loaded: boolean } {
  const [list, setList] = useState<LiveChatWidget[]>(() => cache?.list ?? [])
  const [loaded, setLoaded] = useState(!!cache)
  useEffect(() => {
    let alive = true
    void load().then((l) => {
      if (!alive) return
      setList(l)
      setLoaded(true)
    })
    return () => {
      alive = false
    }
  }, [])
  return { widgets: list, loaded }
}
