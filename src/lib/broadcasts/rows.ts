// The Broadcasts table: WhatsApp broadcasts, email and SMS campaigns and repeating schedules, shown as one list.
// Pure functions only (mapping, filtering, column preferences) so they are easy to test; the page does the loading.

import type { ScheduleRow } from '@/lib/broadcasts/scheduler'
import type { CampaignSummary } from '@/lib/campaigns/queries'
import type { Broadcast } from '@/types'

export type RowChannel = 'whatsapp' | 'email' | 'sms'
/** now = sent as soon as it was made, later = scheduled for a time, repeating = a rule that sends again and again. */
export type RowType = 'now' | 'later' | 'repeating'
export const ROW_CHANNELS: RowChannel[] = ['whatsapp', 'email', 'sms']
export const ROW_TYPES: RowType[] = ['now', 'later', 'repeating']

export interface BroadcastRow {
  key: string
  source: 'broadcast' | 'campaign' | 'repeat'
  id: string
  name: string
  channel: RowChannel
  type: RowType
  /** The template's name; empty when unknown. */
  template: string
  /** draft, scheduled, sending, sent, failed, cancelled; repeating rows: active, paused, ended. */
  status: string
  recipients: number
  delivered: number
  /** People who read or opened it (SMS: who clicked a link); null where nothing can tell. */
  read: number | null
  /** `read` counts clicks: a text has no read receipt. */
  readIsClick?: boolean
  /** When it was sent, is due, or runs next (ISO). */
  date: string
  /** Where a click goes; null for repeating rules (their menu edits them). */
  href: string | null
  /** The rule behind a repeating row. */
  schedule?: ScheduleRow
}

export function fromBroadcast(b: Broadcast): BroadcastRow {
  const later = b.status === 'scheduled'
  return {
    key: `b:${b.id}`, source: 'broadcast', id: b.id, name: b.name, channel: 'whatsapp', type: later ? 'later' : 'now', template: b.template_name ?? '',
    status: b.status, recipients: b.total_recipients ?? 0, delivered: b.delivered_count ?? 0, read: b.read_count ?? 0,
    date: later && b.scheduled_at ? b.scheduled_at : b.created_at, href: `/broadcasts/${b.id}`,
  }
}

export function fromCampaign(c: CampaignSummary, channel: 'email' | 'sms'): BroadcastRow {
  const later = c.status === 'scheduled'
  return {
    key: `c:${c.id}`, source: 'campaign', id: c.id, name: c.name, channel, type: later ? 'later' : 'now', template: c.template_name ?? '',
    status: c.status, recipients: c.total_recipients ?? 0, delivered: c.delivered ?? 0, read: channel === 'email' ? c.opened ?? 0 : c.has_links ? c.clicked ?? 0 : null,
    ...(channel === 'sms' && c.has_links ? { readIsClick: true } : {}),
    date: later && c.scheduled_at ? c.scheduled_at : c.created_at, href: `/broadcasts/${channel}/${c.id}`,
  }
}

export function fromSchedule(s: ScheduleRow): BroadcastRow {
  return {
    key: `r:${s.id}`, source: 'repeat', id: s.id, name: s.name, channel: s.channel ?? 'whatsapp', type: 'repeating', template: s.template_name ?? '',
    status: s.status === 'active' && !s.next_run_at ? 'ended' : s.status, recipients: 0, delivered: 0, read: null,
    date: s.next_run_at ?? s.last_run_at ?? new Date(0).toISOString(), href: null, schedule: s,
  }
}

/** Newest first, with repeating rules and scheduled ones by their next time among the rest. */
export function mergeRows(...lists: BroadcastRow[][]): BroadcastRow[] {
  return lists.flat().sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
}

// ---------------------------------------------------------------- filters

export type DatePreset = 'any' | 'today' | '7d' | '30d' | '90d' | 'custom'
export interface RowFilters {
  search: string
  channels: RowChannel[]
  types: RowType[]
  statuses: string[]
  templates: string[]
  date: DatePreset
  /** For `custom`: inclusive local dates, YYYY-MM-DD. */
  from: string
  to: string
}
export const NO_FILTERS: RowFilters = { search: '', channels: [], types: [], statuses: [], templates: [], date: 'any', from: '', to: '' }

export function hasFilters(f: RowFilters): boolean {
  return Boolean(f.search.trim() || f.channels.length || f.types.length || f.statuses.length || f.templates.length || f.date !== 'any')
}

/** Number of filters in use (the search box is not counted: it has its own field). */
export function filterCount(f: RowFilters): number {
  return (f.channels.length ? 1 : 0) + (f.types.length ? 1 : 0) + (f.statuses.length ? 1 : 0) + (f.templates.length ? 1 : 0) + (f.date !== 'any' ? 1 : 0)
}

const DAY = 86_400_000
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
const parseDay = (s: string): number | null => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`).getTime() : null)

/** The time window a date filter means (ms, end exclusive), or null for "any time" / an unfinished custom range. */
export function dateWindow(f: Pick<RowFilters, 'date' | 'from' | 'to'>, now = new Date()): { from: number; to: number } | null {
  const today = dayStart(now)
  if (f.date === 'today') return { from: today, to: today + DAY }
  if (f.date === '7d') return { from: today - 6 * DAY, to: today + DAY }
  if (f.date === '30d') return { from: today - 29 * DAY, to: today + DAY }
  if (f.date === '90d') return { from: today - 89 * DAY, to: today + DAY }
  if (f.date === 'custom') {
    const from = parseDay(f.from)
    const to = parseDay(f.to)
    if (from === null && to === null) return null
    return { from: from ?? -Infinity, to: to === null ? Infinity : to + DAY }
  }
  return null
}

export function filterRows(rows: BroadcastRow[], f: RowFilters, now = new Date()): BroadcastRow[] {
  const q = f.search.trim().toLowerCase()
  const window = dateWindow(f, now)
  return rows.filter((r) => {
    if (q && !r.name.toLowerCase().includes(q) && !r.template.toLowerCase().includes(q)) return false
    if (f.channels.length && !f.channels.includes(r.channel)) return false
    if (f.types.length && !f.types.includes(r.type)) return false
    if (f.statuses.length && !f.statuses.includes(r.status)) return false
    if (f.templates.length && !f.templates.includes(r.template)) return false
    if (window) {
      const t = Date.parse(r.date)
      if (!(t >= window.from && t < window.to)) return false
    }
    return true
  })
}

/** Old links: ?tab=scheduled|repeating and ?channel=email|sms become starting filters. */
export function filtersFromQuery(params: URLSearchParams): RowFilters {
  const tab = params.get('tab')
  const channel = params.get('channel')
  return {
    ...NO_FILTERS,
    types: tab === 'scheduled' ? ['later'] : tab === 'repeating' ? ['repeating'] : [],
    channels: channel === 'email' || channel === 'sms' || channel === 'whatsapp' ? [channel] : [],
  }
}

export function distinct(rows: BroadcastRow[], pick: (r: BroadcastRow) => string): string[] {
  return [...new Set(rows.map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

export function paginate<T>(rows: T[], page: number, size: number): { rows: T[]; pages: number; page: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const p = Math.min(Math.max(0, page), pages - 1)
  return { rows: rows.slice(p * size, p * size + size), pages, page: p }
}

// ---------------------------------------------------------------- columns

export const COLUMN_IDS = ['channel', 'type', 'template', 'recipients', 'delivery', 'read', 'status', 'date'] as const
export type ColumnId = (typeof COLUMN_IDS)[number]

/** Every column shows unless the person hid it. The name is always there. Bad or old saved data means "show all". */
export function parseColumnPrefs(raw: string | null): ColumnId[] {
  if (!raw) return []
  try {
    const p = JSON.parse(raw) as { hidden?: unknown }
    return Array.isArray(p.hidden) ? p.hidden.filter((x): x is ColumnId => (COLUMN_IDS as readonly string[]).includes(String(x))) : []
  } catch {
    return []
  }
}

export const columnPrefsKey = (accountId: string) => `ogadesk:broadcast-columns:${accountId}`
