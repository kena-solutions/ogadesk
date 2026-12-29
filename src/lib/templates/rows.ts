// The Templates table: WhatsApp, email and SMS templates shown as one list.
// Pure functions only (mapping, filtering, bulk rules, column preferences) so they are easy to test; the page does the loading.

import { dateWindow, paginate, type DatePreset } from '@/lib/broadcasts/rows'
import type { MessageTemplate } from '@/types'
import { canRetryTemplate } from '@/lib/whatsapp/template-retry-rules'

import type { EmailTemplateSummary } from './email-templates'
import type { SmsTemplate } from './sms-templates'

export { paginate, type DatePreset }

export type TemplateChannel = 'whatsapp' | 'email' | 'sms'
export const TEMPLATE_CHANNELS: TemplateChannel[] = ['whatsapp', 'email', 'sms']

/** What the edit button of a WhatsApp row does (the same rules the old cards used). */
export type WhatsAppEdit = 'edit' | 'draft' | 'resubmit' | 'view' | null

export interface TemplateRow {
  key: string
  channel: TemplateChannel
  id: string
  name: string
  /** utility, marketing, authentication (WhatsApp) or transactional, marketing (email, SMS). */
  category: string
  /** WhatsApp: Meta's status lower-cased (approved, pending ...). Email and SMS: ready, review, blocked. */
  status: string
  preview: string
  language: string
  numberId: string | null
  /** ISO. */
  updatedAt: string
  /** Where a click goes; null for WhatsApp (its edit dialog opens instead). */
  href: string | null
  wa?: { edit: WhatsAppEdit; retry: boolean; onMeta: boolean }
}

const oneLine = (s: string | null | undefined, max = 400) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export function waEdit(t: Pick<MessageTemplate, 'status' | 'meta_template_id' | 'category'>): WhatsAppEdit {
  const status = t.status ?? 'DRAFT'
  const retry = canRetryTemplate(t)
  // Meta is reviewing it: it opens to read, nothing can be changed until the answer comes.
  if (status === 'PENDING') return 'view'
  if (status === 'APPROVED' && t.category !== 'Authentication') return 'edit'
  if (retry && !t.meta_template_id) return 'draft'
  if ((status === 'REJECTED' || status === 'PAUSED') && !retry) return 'resubmit'
  return null
}

export function fromWhatsApp(t: MessageTemplate): TemplateRow {
  return {
    key: `w:${t.id}`, channel: 'whatsapp', id: t.id, name: t.name, category: (t.category ?? '').toLowerCase(), status: (t.status ?? 'DRAFT').toLowerCase(),
    preview: oneLine(t.body_text), language: t.language ?? '', numberId: t.whatsapp_config_id ?? null, updatedAt: t.last_submitted_at ?? t.created_at, href: null,
    wa: { edit: waEdit(t), retry: canRetryTemplate(t), onMeta: Boolean(t.meta_template_id) },
  }
}

export function fromEmail(t: EmailTemplateSummary): TemplateRow {
  return {
    key: `e:${t.id}`, channel: 'email', id: t.id, name: t.name, category: t.category ?? 'marketing', status: t.status,
    preview: oneLine(t.subject ? `${t.subject}${t.preview ? ` - ${t.preview}` : ''}` : t.preview), language: '', numberId: null, updatedAt: t.updated_at, href: `/message-templates/email/${t.id}`,
  }
}

export function fromSms(t: SmsTemplate): TemplateRow {
  return {
    key: `s:${t.id}`, channel: 'sms', id: t.id, name: t.name, category: t.category ?? 'marketing', status: t.status, preview: oneLine(t.body),
    language: '', numberId: null, updatedAt: t.updated_at, href: `/message-templates/sms/${t.id}`,
  }
}

/** Newest change first. */
export const sortRows = (rows: TemplateRow[]): TemplateRow[] => [...rows].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))

// ---------------------------------------------------------------- filters

export interface TemplateFilters {
  search: string
  channels: TemplateChannel[]
  categories: string[]
  statuses: string[]
  date: DatePreset
  from: string
  to: string
}
export const NO_TEMPLATE_FILTERS: TemplateFilters = { search: '', channels: [], categories: [], statuses: [], date: 'any', from: '', to: '' }

export const hasTemplateFilters = (f: TemplateFilters) => Boolean(f.search.trim() || f.channels.length || f.categories.length || f.statuses.length || f.date !== 'any')
/** Filters in use; the search box has its own field and is not counted. */
export const templateFilterCount = (f: TemplateFilters) => (f.channels.length ? 1 : 0) + (f.categories.length ? 1 : 0) + (f.statuses.length ? 1 : 0) + (f.date !== 'any' ? 1 : 0)

export function filterTemplateRows(rows: TemplateRow[], f: TemplateFilters, now = new Date()): TemplateRow[] {
  const q = f.search.trim().toLowerCase()
  const window = dateWindow(f, now)
  return rows.filter((r) => {
    if (q && !r.name.toLowerCase().includes(q) && !r.preview.toLowerCase().includes(q)) return false
    if (f.channels.length && !f.channels.includes(r.channel)) return false
    if (f.categories.length && !f.categories.includes(r.category)) return false
    if (f.statuses.length && !f.statuses.includes(r.status)) return false
    if (window) {
      const t = Date.parse(r.updatedAt)
      if (!(t >= window.from && t < window.to)) return false
    }
    return true
  })
}

export const distinctValues = (rows: TemplateRow[], pick: (r: TemplateRow) => string): string[] => [...new Set(rows.map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b))

// ---------------------------------------------------------------- bulk actions

export type BulkAction = 'duplicate' | 'category' | 'retry' | 'delete'
/** At most this many copies per click. */
export const MAX_BULK_DUPLICATES = 20

/** Does the action apply to this row? WhatsApp rows are deleted and retried, never duplicated or relabelled. */
export function appliesTo(action: BulkAction, r: TemplateRow): boolean {
  switch (action) {
    case 'duplicate':
    case 'category': return r.channel !== 'whatsapp'
    case 'retry': return r.channel === 'whatsapp' && Boolean(r.wa?.retry)
    case 'delete': return true
  }
}

/** How many of the selected rows each action fits; an action with 0 is disabled. */
export function bulkCounts(rows: TemplateRow[]): Record<BulkAction, number> {
  return { duplicate: rows.filter((r) => appliesTo('duplicate', r)).length, category: rows.filter((r) => appliesTo('category', r)).length, retry: rows.filter((r) => appliesTo('retry', r)).length, delete: rows.length }
}

// ---------------------------------------------------------------- columns

export const COLUMN_IDS = ['channel', 'category', 'preview', 'status', 'language', 'number', 'updated'] as const
export type ColumnId = (typeof COLUMN_IDS)[number]
/** Hidden until the person turns them on (the Number column is only offered with several WhatsApp numbers). */
export const HIDDEN_BY_DEFAULT: ColumnId[] = ['language', 'number']

/** Hidden columns from storage; null (nothing saved) or bad data means the defaults. The name is always there. */
export function parseColumnPrefs(raw: string | null): ColumnId[] {
  if (!raw) return HIDDEN_BY_DEFAULT
  try {
    const p = JSON.parse(raw) as { hidden?: unknown }
    return Array.isArray(p.hidden) ? p.hidden.filter((x): x is ColumnId => (COLUMN_IDS as readonly string[]).includes(String(x))) : HIDDEN_BY_DEFAULT
  } catch {
    return HIDDEN_BY_DEFAULT
  }
}
export const columnPrefsKey = (accountId: string) => `ogadesk:template-columns:${accountId}`
