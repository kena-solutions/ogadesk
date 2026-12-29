'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { createClient } from '@/lib/supabase/client'
import type { ServerEvent } from '@/lib/assistant/chat'
import { AUTOMATIONS_CHANGED } from '@/lib/automations/changed-event'

// Client state for one assistant chat: sends a turn and reads the server-sent events back into message parts, loads and
// switches saved chats (own rows only, via RLS), and decides approvals.

export type UiPart =
  | { type: 'text'; text: string; live?: boolean }
  | { type: 'tool'; name: string; label: string; state: 'running' | 'done' | 'failed'; summary: string; link: string | null; verified?: boolean | null }
  | { type: 'approval'; id: string; tool: string; summary: string; state: 'pending' | 'running' | 'done' | 'failed' | 'cancelled'; message?: string; link?: string | null; verified?: boolean | null }
  | { type: 'notice'; kind: string; message: string }

export interface UiMessage { id: string; role: 'user' | 'assistant'; parts: UiPart[] }
export interface ChatSummary { id: string; title: string; updated_at: string }
export interface Credits { allowed: boolean; used: number; limit: number | null; remaining: number | null; trial: boolean }

const uid = () => Math.random().toString(36).slice(2)

type StoredPart = { type: string; [k: string]: unknown }

function fromStored(parts: StoredPart[], approvals: Map<string, { status: string; summary: string; result: { text?: string; verified?: boolean | null; note?: string } | null }>): UiPart[] {
  const out: UiPart[] = []
  for (const p of parts ?? []) {
    if (p.type === 'text') out.push({ type: 'text', text: String(p.text ?? '') })
    else if (p.type === 'tool') out.push({ type: 'tool', name: String(p.name), label: String(p.label ?? p.name), state: p.ok ? 'done' : 'failed', summary: String(p.summary ?? ''), link: (p.link as string | null) ?? null, verified: (p.verified as boolean | null | undefined) ?? null })
    else if (p.type === 'notice') out.push({ type: 'notice', kind: String(p.kind), message: String(p.message ?? '') })
    else if (p.type === 'approval') {
      const a = approvals.get(String(p.id))
      const state = !a || a.status === 'pending' ? 'pending' : a.status === 'approved' ? 'done' : a.status === 'rejected' ? 'cancelled' : 'failed'
      out.push({ type: 'approval', id: String(p.id), tool: String(p.tool), summary: String(p.summary ?? a?.summary ?? ''), state, message: state === 'failed' ? (a?.result?.verified === false ? a.result.note : a?.result?.text) : undefined, verified: a?.result?.verified ?? null })
    }
  }
  return out
}

export function useAssistantChat(opts: { pathname: string; locale: string }) {
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [credits, setCredits] = useState<Credits | null>(null)
  const [loadError, setLoadError] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const convRef = useRef<string | null>(null)
  convRef.current = conversationId
  const messagesRef = useRef<UiMessage[]>([])
  messagesRef.current = messages
  const busyRef = useRef(false)
  busyRef.current = busy

  const refreshChats = useCallback(async () => {
    const { data } = await createClient().from('assistant_conversations').select('id, title, updated_at').order('updated_at', { ascending: false }).limit(40)
    setChats((data ?? []) as ChatSummary[])
  }, [])

  const refreshCredits = useCallback(async () => {
    try {
      const res = await fetch('/api/assistant/status', { cache: 'no-store' })
      if (res.ok) setCredits(((await res.json()) as { credits: Credits | null }).credits)
    } catch { /* the meter is a nicety */ }
  }, [])

  // Load the chat list and the credits meter once on mount (data fetch, not derived state).
  useEffect(() => {
    const id = setTimeout(() => { void refreshChats(); void refreshCredits() }, 0)
    return () => clearTimeout(id)
  }, [refreshChats, refreshCredits])
  useEffect(() => () => abort.current?.abort(), [])

  const patchLast = (fn: (parts: UiPart[]) => UiPart[]) =>
    setMessages((m) => { const copy = [...m]; const i = copy.length - 1; if (i >= 0 && copy[i].role === 'assistant') copy[i] = { ...copy[i], parts: fn(copy[i].parts) }; return copy })

  const onEvent = useCallback((e: ServerEvent) => {
    switch (e.type) {
      case 'conversation': setConversationId(e.id); void refreshChats(); break
      case 'tool_start': patchLast((p) => [...p, { type: 'tool', name: e.name, label: e.label, state: 'running', summary: '', link: null }]); break
      case 'tool_result': if (e.ok && e.name.endsWith('_automation')) window.dispatchEvent(new Event(AUTOMATIONS_CHANGED)); patchLast((p) => {
        const idx = [...p].reverse().findIndex((x) => x.type === 'tool' && x.name === e.name && x.state === 'running')
        const at = idx === -1 ? -1 : p.length - 1 - idx
        const done: UiPart = { type: 'tool', name: e.name, label: e.label, state: e.ok ? 'done' : 'failed', summary: e.summary, link: e.link, verified: e.verified }
        return at === -1 ? [...p, done] : p.map((x, i) => (i === at ? done : x))
      }); break
      case 'approval': patchLast((p) => [...p, { type: 'approval', id: e.id, tool: e.tool, summary: e.summary, state: 'pending' }]); break
      case 'text_delta': patchLast((p) => {
        const last = p[p.length - 1]
        return last && last.type === 'text' && last.live ? [...p.slice(0, -1), { ...last, text: last.text + e.text }] : [...p, { type: 'text', text: e.text, live: true }]
      }); break
      case 'text_reset': patchLast((p) => p.filter((x) => !(x.type === 'text' && x.live))); break
      // The finished reply replaces whatever was streamed (or is added whole when the provider did not stream).
      case 'text': patchLast((p) => [...p.filter((x) => !(x.type === 'text' && x.live)), { type: 'text', text: e.text }]); break
      case 'notice': patchLast((p) => [...p, { type: 'notice', kind: e.kind, message: e.message }]); break
      case 'done':
        setBusy(false); void refreshCredits(); void refreshChats()
        // A follow-up that had nothing to say leaves an empty placeholder: remove it.
        setMessages((m) => (m.length && m[m.length - 1].role === 'assistant' && m[m.length - 1].parts.length === 0 ? m.slice(0, -1) : m))
        break
    }
  }, [refreshChats, refreshCredits])

  /** One turn: `text` is what the person typed; a continuation has none (the app reports what an approval did and carries on). */
  const run = useCallback(async (text: string | null) => {
    setBusy(true)
    setMessages((m) => [...m, ...(text ? [{ id: uid(), role: 'user' as const, parts: [{ type: 'text' as const, text }] }] : []), { id: uid(), role: 'assistant', parts: [] }])
    const ctl = new AbortController()
    abort.current = ctl
    try {
      const res = await fetch('/api/assistant/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ ...(text ? { text } : { continuation: true }), conversation_id: convRef.current, pathname: opts.pathname, locale: opts.locale }),
      })
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null
        onEvent({ type: 'notice', kind: res.status === 402 ? 'upgrade' : 'unavailable', message: err?.error ?? '' })
        onEvent({ type: 'done', messageId: null, credits: null })
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      for (;;) {
        const { value: chunk, done } = await reader.read()
        if (done) break
        buf += decoder.decode(chunk, { stream: true })
        let at: number
        while ((at = buf.indexOf('\n\n')) !== -1) {
          const line = buf.slice(0, at).trim()
          buf = buf.slice(at + 2)
          if (line.startsWith('data:')) { try { onEvent(JSON.parse(line.slice(5)) as ServerEvent) } catch { /* ignore a torn line */ } }
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') onEvent({ type: 'notice', kind: 'unavailable', message: '' })
    } finally {
      setBusy(false)
    }
  }, [onEvent, opts.pathname, opts.locale])

  const send = useCallback(async (text: string) => {
    const value = text.trim()
    if (!value || busyRef.current) return
    await run(value)
  }, [run])

  const decide = useCallback(async (id: string, approve: boolean) => {
    const setState = (state: 'running' | 'done' | 'failed' | 'cancelled', message?: string, link?: string | null, verified?: boolean | null) => {
      setMessages((ms) => ms.map((m) => ({ ...m, parts: m.parts.map((p) => (p.type === 'approval' && p.id === id ? { ...p, state, message, link, verified } : p)) })))
      messagesRef.current = messagesRef.current.map((m) => ({ ...m, parts: m.parts.map((p) => (p.type === 'approval' && p.id === id ? { ...p, state } : p)) }))
    }
    setState('running')
    try {
      const res = await fetch('/api/assistant/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, approve }) })
      const r = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; link?: string | null; verified?: boolean | null } | null
      if (!approve && r?.ok) setState('cancelled')
      else setState(r?.ok ? 'done' : 'failed', r?.message, r?.link, r?.verified)
      if (approve && r?.ok) window.dispatchEvent(new Event(AUTOMATIONS_CHANGED))
    } catch { setState('failed') }
    // Once nothing is left waiting, the assistant reports the outcome and carries on with the task by itself:
    // the person never has to ask "are you done?".
    const stillWaiting = messagesRef.current.some((m) => m.parts.some((p) => p.type === 'approval' && (p.state === 'pending' || p.state === 'running')))
    if (!stillWaiting && !busyRef.current) await run(null)
  }, [run])

  const reset = useCallback(() => { abort.current?.abort(); setMessages([]); setConversationId(null); setBusy(false); setLoadError(false) }, [])

  const openChat = useCallback(async (id: string) => {
    abort.current?.abort(); setBusy(false); setLoadError(false)
    const db = createClient()
    const [msgs, apps] = await Promise.all([
      db.from('assistant_messages').select('id, role, parts, created_at').eq('conversation_id', id).order('created_at', { ascending: true }),
      db.from('assistant_approvals').select('id, tool, status, summary, result').eq('conversation_id', id),
    ])
    if (msgs.error) { setLoadError(true); return }
    const approvalRows = (apps.data ?? []) as Array<{ id: string; tool: string; status: string; summary: string; result: { text?: string } | null }>
    const approvals = new Map(approvalRows.map((a) => [a.id, a]))
    const loaded: UiMessage[] = ((msgs.data ?? []) as Array<{ id: string; role: 'user' | 'assistant'; parts: StoredPart[] }>).map((m) => ({ id: m.id, role: m.role, parts: fromStored(m.parts, approvals) }))
    // An approval still waiting must never be hidden: if no message carries its card (e.g. the reply was cut off), show it last.
    const shown = new Set(loaded.flatMap((m) => m.parts.flatMap((p) => (p.type === 'approval' ? [p.id] : []))))
    const orphans = approvalRows.filter((a) => a.status === 'pending' && !shown.has(a.id))
    if (orphans.length) loaded.push({ id: 'pending-approvals', role: 'assistant', parts: orphans.map((a) => ({ type: 'approval' as const, id: a.id, tool: a.tool, summary: a.summary, state: 'pending' as const })) })
    setConversationId(id)
    setMessages(loaded)
  }, [])

  const removeChat = useCallback(async (id: string) => {
    await createClient().from('assistant_conversations').delete().eq('id', id)
    if (convRef.current === id) reset()
    void refreshChats()
  }, [refreshChats, reset])

  return { messages, busy, chats, credits, loadError, conversationId, send, decide, reset, openChat, removeChat }
}
