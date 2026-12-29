'use client'

import { useCallback, useEffect, useSyncExternalStore } from 'react'

import type { AgentDto } from '@/lib/ai/agents-client'
import { createClient } from '@/lib/supabase/client'
import type { AccountMember, CustomField, MessageTemplate, Tag } from '@/types'

// The lists the automation builder offers in its dropdowns. Each is loaded when a dropdown first needs it, shared
// by every dropdown showing it, can be refreshed (after creating something in another tab), and is forgotten once
// nothing shows it.

export interface NamedItem {
  id: string
  name: string
}

export interface TemplateItem extends NamedItem {
  mailbox_id?: string | null
  email_sender_id?: string | null
}

export interface EmailFrom {
  id: string
  kind: 'sender' | 'mailbox'
  name: string | null
  address: string
}

export interface ResourceItems {
  tags: Tag
  members: AccountMember
  whatsappTemplates: MessageTemplate
  customFields: CustomField
  pipelines: NamedItem
  stages: NamedItem & { pipeline_id: string; position: number }
  segments: NamedItem
  forms: NamedItem
  aiAgents: AgentDto
  emailTemplates: TemplateItem
  smsTemplates: TemplateItem
  emailFrom: EmailFrom
  smsSenders: { id: string; value: string }
  whatsappNumbers: { id: string; label: string | null; display_phone_number: string | null; verified_name: string | null; phone_number_id: string }
}

export type ResourceKey = keyof ResourceItems

async function rows<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as T[]
}

async function api<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`${url} ${res.status}`)
  return (await res.json()) as T
}

// Only what a broadcast could send: a draft or an API-only (transactional) template would fail the step.
async function templates(channel: 'email' | 'sms'): Promise<TemplateItem[]> {
  const { templates } = await api<{ templates?: (TemplateItem & { status: string; category?: string })[] }>(`/api/templates/${channel}`)
  return (templates ?? []).filter((t) => t.status === 'ready' && t.category !== 'transactional')
}

type Domain = { id: string; domain: string; sending_allowed: boolean }

/** Senders first, then mailboxes, on domains that can send: the order and addresses the send itself uses. */
async function emailFrom(): Promise<EmailFrom[]> {
  const data = await api<{
    domains?: Domain[]
    senders?: { id: string; domain_id: string; local_part: string; name: string }[]
    mailboxes?: { id: string; domain_id: string; address: string; host: string; sender_name: string | null }[]
  }>('/api/account/email-domain')
  const domains = new Map((data.domains ?? []).filter((d) => d.sending_allowed).map((d) => [d.id, d.domain]))
  return [
    ...(data.senders ?? []).flatMap((s): EmailFrom[] => {
      const domain = domains.get(s.domain_id)
      return domain ? [{ id: s.id, kind: 'sender', name: s.name, address: `${s.local_part}@${domain}` }] : []
    }),
    ...(data.mailboxes ?? []).flatMap((m): EmailFrom[] => {
      const domain = domains.get(m.domain_id)
      if (!domain) return []
      // A mailbox on a subdomain sends from the connected domain.
      const address = m.host === domain ? m.address : `${m.address.split('@')[0]}@${domain}`
      return [{ id: m.id, kind: 'mailbox', name: m.sender_name, address }]
    }),
  ]
}

const LOADERS: { [K in ResourceKey]: () => Promise<ResourceItems[K][]> } = {
  tags: () => rows(createClient().from('tags').select('*').order('name')),
  members: async () => (await api<{ members?: AccountMember[] }>('/api/account/members')).members ?? [],
  // Only approved templates can be sent.
  whatsappTemplates: () => rows(createClient().from('message_templates').select('*').eq('status', 'APPROVED').order('name')),
  customFields: () => rows(createClient().from('custom_fields').select('*').order('field_name')),
  pipelines: () => rows(createClient().from('pipelines').select('id, name').order('name')),
  stages: () => rows(createClient().from('pipeline_stages').select('id, name, pipeline_id, position').order('position')),
  segments: () => rows(createClient().from('segments').select('id, name').order('name')),
  forms: () => rows(createClient().from('forms').select('id, name').is('archived_at', null).order('name')),
  aiAgents: async () => (await api<{ agents?: AgentDto[] }>('/api/ai/agents')).agents ?? [],
  emailTemplates: () => templates('email'),
  smsTemplates: () => templates('sms'),
  emailFrom,
  smsSenders: async () => (await api<{ senders?: { id: string; value: string }[] }>('/api/channels/sms/info')).senders ?? [],
  whatsappNumbers: async () => (await api<{ connections?: ResourceItems['whatsappNumbers'][] }>('/api/whatsapp/connections')).connections ?? [],
}

interface State<T> {
  items: T[]
  loading: boolean
  failed: boolean
  /** At least one load has succeeded. */
  loaded: boolean
}

export type Resource<T> = State<T> & { reload: () => void }

const IDLE: State<never> = { items: [], loading: true, failed: false, loaded: false }
const store = new Map<ResourceKey, State<unknown>>()
const listeners = new Map<ResourceKey, Set<() => void>>()

function publish(key: ResourceKey, state: State<unknown>) {
  // A load that finishes after the last dropdown closed is dropped, so the next one fetches afresh.
  if (!listeners.get(key)?.size) return
  store.set(key, state)
  listeners.get(key)?.forEach((fn) => fn())
}

async function load(key: ResourceKey) {
  const before = store.get(key)
  publish(key, { items: before?.items ?? [], loaded: before?.loaded ?? false, loading: true, failed: false })
  try {
    const items = await LOADERS[key]()
    publish(key, { items, loaded: true, loading: false, failed: false })
  } catch (err) {
    console.error(`[automations] could not load ${key}`, err)
    publish(key, { items: before?.items ?? [], loaded: before?.loaded ?? false, loading: false, failed: true })
  }
}

export function useResource<K extends ResourceKey>(key: K): Resource<ResourceItems[K]> {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const set = listeners.get(key) ?? new Set()
      listeners.set(key, set.add(onChange))
      return () => {
        set.delete(onChange)
        if (set.size === 0) store.delete(key)
      }
    },
    [key],
  )
  const state = useSyncExternalStore(
    subscribe,
    () => (store.get(key) ?? IDLE) as State<ResourceItems[K]>,
    () => IDLE as State<ResourceItems[K]>,
  )
  useEffect(() => {
    if (!store.has(key)) void load(key)
  }, [key])
  const reload = useCallback(() => void load(key), [key])
  return { ...state, reload }
}
