// ============================================================
// Reading `automations.trigger_config`. Pure (no database, safe in the browser) so the engine,
// activation validation, the schedule runner and the builder agree on what a saved trigger means.
// ============================================================

import type { Frequency, RepeatRule } from '@/lib/broadcasts/schedule'
import { isChannelId, type ChannelId } from '@/lib/channels/registry'

import { isValidTimeZone } from './time-of-day'

/** Unset means these. Email is only ever opted into, so automations saved before it never answer mail. */
export const DEFAULT_TRIGGER_CHANNELS: readonly ChannelId[] = ['whatsapp', 'web_chat']

const CHANNEL_TRIGGERS: Record<string, readonly ChannelId[]> = {
  new_message_received: ['whatsapp', 'web_chat', 'email'],
  first_inbound_message: ['whatsapp', 'web_chat', 'email'],
  keyword_match: ['whatsapp', 'web_chat', 'email'],
  new_contact_created: ['whatsapp', 'web_chat', 'email'],
  // Email has no buttons to tap.
  interactive_reply: ['whatsapp', 'web_chat'],
}

/** The channels a trigger type can listen on; empty = the trigger is not about a channel. */
export function channelsFor(triggerType: string): readonly ChannelId[] {
  return CHANNEL_TRIGGERS[triggerType] ?? []
}

type Config = Record<string, unknown> | null | undefined
const cfg = (config: unknown): Record<string, unknown> => (config && typeof config === 'object' ? (config as Record<string, unknown>) : {})
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])

export function triggerChannels(config: unknown): ChannelId[] {
  const picked = strings(cfg(config).channels).filter(isChannelId)
  return picked.length > 0 ? picked : [...DEFAULT_TRIGGER_CHANNELS]
}

/** Tags a trigger or audience names. Automations saved before multi-select carry a single `tag_id`. */
export function tagIdsOf(config: unknown): string[] {
  const c = cfg(config)
  if (Array.isArray(c.tag_ids)) return strings(c.tag_ids)
  return typeof c.tag_id === 'string' && c.tag_id.trim() ? [c.tag_id] : []
}

// ------------------------------------------------------------
// Schedules
// ------------------------------------------------------------

export const SCHEDULE_FREQUENCIES = ['daily', 'weekly', 'monthly'] as const
export const MAX_SCHEDULE_CONTACTS = 2000

export type ScheduleAudience =
  | { type: 'segment'; segment_id: string }
  | { type: 'tag'; tag_ids: string[] }
  | { type: 'quiet'; quiet_days: number; channels: ChannelId[] }

export interface ScheduleConfig {
  frequency: (typeof SCHEDULE_FREQUENCIES)[number]
  /** 0 = Sunday (weekly). */
  weekdays: number[]
  /** 1-31 (monthly). */
  month_day: number
  /** 'HH:mm' in `timezone`. */
  time: string
  timezone: string
  audience: ScheduleAudience
}

export type ScheduleProblem = 'schedule' | 'audience'

/** The rule part, or null when it is missing or wrong (e.g. the old free-text cron string). */
export function scheduleRule(config: Config): RepeatRule | null {
  const c = cfg(config)
  const frequency = c.frequency as Frequency
  if (!(SCHEDULE_FREQUENCIES as readonly string[]).includes(frequency)) return null
  if (typeof c.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time)) return null
  if (!isValidTimeZone(c.timezone)) return null
  const weekdays = Array.isArray(c.weekdays) ? c.weekdays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6) : []
  if (frequency === 'weekly' && weekdays.length === 0) return null
  const monthDay = Number(c.month_day)
  if (frequency === 'monthly' && !(Number.isInteger(monthDay) && monthDay >= 1 && monthDay <= 31)) return null
  return { frequency, weekdays, monthDay: frequency === 'monthly' ? monthDay : null, time: c.time, timezone: c.timezone as string }
}

export function scheduleAudience(config: Config): ScheduleAudience | null {
  const a = cfg(cfg(config).audience)
  if (a.type === 'segment') return typeof a.segment_id === 'string' && a.segment_id ? { type: 'segment', segment_id: a.segment_id } : null
  if (a.type === 'tag') {
    const tag_ids = strings(a.tag_ids)
    return tag_ids.length > 0 ? { type: 'tag', tag_ids } : null
  }
  if (a.type === 'quiet') {
    const days = Number(a.quiet_days)
    if (!Number.isInteger(days) || days < 1 || days > 365) return null
    return { type: 'quiet', quiet_days: days, channels: triggerChannels(a) }
  }
  return null
}
