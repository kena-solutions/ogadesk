// Create, change and remove scheduled and repeating broadcasts. Called by the API routes, which check the
// caller's role first; `db` is the service-role client, so every statement here carries the account id.

import type { SupabaseClient } from '@supabase/supabase-js'

import { assertFeature, getLimit, PlanLimitError } from '@/lib/billing/entitlements'
import { serializeAudience, type AudienceConfig } from '@/lib/broadcast-audience'
import { campaignChannelOpen, runCampaignRepeat, type CampaignChannel } from '@/lib/broadcasts/campaign-run'
import type { VariableMapping } from '@/lib/broadcasts/params'
import { FREQUENCIES, nextRun, zonedInstant, type Frequency, type RepeatRule } from '@/lib/broadcasts/schedule'
import { broadcastFromSchedule, ruleOf, type ScheduleRow } from '@/lib/broadcasts/scheduler'
import { resolveFrom } from '@/lib/channels/email/from'
import { DELIVERY_LOCK_STALE_MS } from '@/lib/whatsapp/broadcast-delivery-lease'

export type ScheduleErrorCode = 'invalid' | 'past' | 'no_runs' | 'template_missing' | 'date_field' | 'locked' | 'not_found' | 'no_contacts' | 'unavailable' | 'no_sender'

export class ScheduleError extends Error {
  constructor(readonly code: ScheduleErrorCode, readonly status = 400) {
    super(code)
    this.name = 'ScheduleError'
  }
}

export type When =
  | { mode: 'later'; at: string }
  | {
      mode: 'repeat'
      frequency: Frequency
      weekdays?: number[]
      monthDay?: number | null
      time: string
      dateFieldId?: string | null
      daysBefore?: number
      endsOn?: string | null
      maxRuns?: number | null
    }

export interface ScheduleInput {
  name: string
  templateName: string
  templateLanguage?: string
  variables?: Record<string, VariableMapping>
  headerMediaUrl?: string | null
  whatsappConfigId?: string | null
  audience: AudienceConfig
  skipRecentDays?: number | null
  when: When
}

/** A repeating email or SMS broadcast. There is no one-off form here: those are campaigns. */
export interface CampaignRepeatInput {
  channel: CampaignChannel
  name: string
  templateId: string
  audience: AudienceConfig
  permissionConfirmed?: boolean
  emailSenderId?: string | null
  senderId?: string | null
  skipBadAddresses?: boolean
  when: When
}

const MAX_CONTACTS = 100_000
const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

const intIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null

function audienceColumns(audience: AudienceConfig) {
  if (!audience || typeof audience !== 'object') throw new ScheduleError('invalid')
  // A CSV list is turned into contacts by the browser before it gets here.
  if (!['all', 'tags', 'custom_field', 'segment', 'contacts'].includes(audience.type)) throw new ScheduleError('invalid')
  const contactIds = audience.type === 'contacts' ? (audience.contactIds ?? []).filter((x) => typeof x === 'string') : null
  if (contactIds && (contactIds.length === 0 || contactIds.length > MAX_CONTACTS)) throw new ScheduleError('invalid')
  return { audience_filter: serializeAudience(audience), audience_contact_ids: contactIds }
}

/** The same for an email or SMS repeat. Each run reads the template again; its name is kept for the list. */
async function campaignColumns(db: SupabaseClient, accountId: string, channel: CampaignChannel, input: CampaignRepeatInput) {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 200) : ''
  if (!name || typeof input.templateId !== 'string' ) throw new ScheduleError('invalid')
  const audience = audienceColumns(input.audience)
  if (!(await campaignChannelOpen(db, accountId, channel))) throw new ScheduleError('unavailable', 403)

  const table = channel === 'sms' ? 'sms_templates' : 'email_templates'
  const { data } = await db.from(table).select('*').eq('account_id', accountId).eq('id', input.templateId).maybeSingle()
  const template = data as { name: string; status: string; category?: string; mailbox_id?: string | null; email_sender_id?: string | null } | null
  if (!template || template.status !== 'ready' || template.category === 'transactional') throw new ScheduleError('template_missing')

  const emailSenderId = channel === 'email' ? input.emailSenderId || null : null
  const smsSenderId = channel === 'sms' ? input.senderId || null : null
  if (emailSenderId) {
    const { data: own } = await db.from('email_senders').select('id').eq('id', emailSenderId).eq('account_id', accountId).maybeSingle()
    if (!own) throw new ScheduleError('invalid')
  }
  if (channel === 'email' && !(await resolveFrom(db, accountId, { senderId: emailSenderId ?? template.email_sender_id, mailboxId: template.mailbox_id }))) {
    throw new ScheduleError('no_sender')
  }
  return {
    channel,
    name,
    template_name: template.name,
    email_template_id: channel === 'email' ? input.templateId : null,
    sms_template_id: channel === 'sms' ? input.templateId : null,
    email_sender_id: emailSenderId,
    sms_sender_id: smsSenderId,
    ...audience,
    audience_filter: { ...audience.audience_filter, ...(channel === 'email' && input.skipBadAddresses ? { skipBadEmails: true } : {}) },
  }
}

export async function createCampaignRepeat(db: SupabaseClient, accountId: string, userId: string, input: CampaignRepeatInput, now: Date = new Date()) {
  if (input.when?.mode !== 'repeat') throw new ScheduleError('invalid')
  await assertFeature(db, accountId, 'broadcast_recurring')
  const message = await campaignColumns(db, accountId, input.channel, input)
  const rule = await repeatColumns(db, accountId, input.when, 0, now)
  const { data, error } = await db.from('broadcast_schedules').insert({ account_id: accountId, user_id: userId, ...message, ...rule }).select('id').single()
  if (error) throw new Error(error.message)
  return { id: (data as { id: string }).id }
}

/** The columns both kinds share, after checking what the caller sent belongs to this account. */
async function messageColumns(db: SupabaseClient, accountId: string, input: ScheduleInput) {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 200) : ''
  if (!name || typeof input.templateName !== 'string') throw new ScheduleError('invalid')
  const audience = audienceColumns(input.audience)

  const language = input.templateLanguage || 'en_US'
  const { data: templates } = await db.from('message_templates').select('id').eq('account_id', accountId).eq('name', input.templateName).limit(1)
  if (!templates?.length) throw new ScheduleError('template_missing')
  if (input.whatsappConfigId) {
    const { data } = await db.from('whatsapp_config').select('id').eq('account_id', accountId).eq('id', input.whatsappConfigId).maybeSingle()
    if (!data) throw new ScheduleError('invalid')
  }
  return {
    name,
    template_name: input.templateName,
    template_language: language,
    template_variables: input.variables ?? {},
    header_media_url: input.headerMediaUrl?.trim() || null,
    whatsapp_config_id: input.whatsappConfigId || null,
    ...audience,
    skip_recent_days: intIn(input.skipRecentDays, 1, 365),
  }
}

async function accountTimezone(db: SupabaseClient, accountId: string): Promise<string> {
  const { data } = await db.from('accounts').select('timezone').eq('id', accountId).maybeSingle()
  return (data as { timezone?: string } | null)?.timezone || 'UTC'
}

/** A plan with no broadcasts at all should say so now, not when the time comes. */
async function assertPlanSends(db: SupabaseClient, accountId: string) {
  const { planName, limit } = await getLimit(db, accountId, 'broadcasts_per_month')
  if (limit === 0) throw new PlanLimitError('broadcasts_per_month', 0, planName)
}

async function scheduledAtFor(db: SupabaseClient, accountId: string, when: When & { mode: 'later' }, now: Date): Promise<string> {
  if (!LOCAL_DATE_TIME.test(when.at)) throw new ScheduleError('invalid')
  const [day, time] = when.at.split('T')
  const at = zonedInstant(day, time, await accountTimezone(db, accountId))
  if (at.getTime() < now.getTime() - 60_000) throw new ScheduleError('past')
  if (at.getTime() > now.getTime() + 366 * 86_400_000) throw new ScheduleError('invalid')
  return at.toISOString()
}

async function repeatColumns(db: SupabaseClient, accountId: string, when: When & { mode: 'repeat' }, runCount: number, now: Date) {
  if (!FREQUENCIES.includes(when.frequency) || !TIME.test(when.time)) throw new ScheduleError('invalid')
  const weekdays = [...new Set((when.weekdays ?? []).filter((d) => intIn(d, 0, 6) !== null))].sort()
  if (when.frequency === 'weekly' && weekdays.length === 0) throw new ScheduleError('invalid')
  const monthDay = when.frequency === 'monthly' ? intIn(when.monthDay, 1, 31) : null
  if (when.frequency === 'monthly' && monthDay === null) throw new ScheduleError('invalid')

  let dateFieldId: string | null = null
  if (when.frequency === 'contact_date') {
    const { data } = await db.from('custom_fields').select('id, field_type').eq('account_id', accountId).eq('id', when.dateFieldId ?? '').maybeSingle()
    const type = (data as { field_type?: string } | null)?.field_type
    if (type !== 'date' && type !== 'datetime') throw new ScheduleError('date_field')
    dateFieldId = when.dateFieldId!
  }
  const endsOn = when.endsOn && DATE.test(when.endsOn) ? when.endsOn : null
  const maxRuns = intIn(when.maxRuns, 1, 1000)
  const timezone = await accountTimezone(db, accountId)
  const rule: RepeatRule = { frequency: when.frequency, weekdays, monthDay, time: when.time, timezone, endsOn, maxRuns, runCount }
  const next = nextRun(rule, now)
  if (!next) throw new ScheduleError('no_runs')
  return {
    frequency: when.frequency,
    weekdays,
    month_day: monthDay,
    date_field_id: dateFieldId,
    days_before: when.frequency === 'contact_date' ? intIn(when.daysBefore, 0, 60) ?? 0 : 0,
    send_time: when.time,
    timezone,
    ends_on: endsOn,
    max_runs: maxRuns,
    next_run_at: next.toISOString(),
  }
}

export async function createScheduled(db: SupabaseClient, accountId: string, userId: string, input: ScheduleInput, now: Date = new Date()) {
  const repeat = input.when?.mode === 'repeat'
  if (!repeat && input.when?.mode !== 'later') throw new ScheduleError('invalid')
  await assertFeature(db, accountId, repeat ? 'broadcast_recurring' : 'broadcast_scheduling')
  await assertPlanSends(db, accountId)
  const message = await messageColumns(db, accountId, input)
  const owner = { account_id: accountId, user_id: userId }

  if (input.when.mode === 'repeat') {
    const rule = await repeatColumns(db, accountId, input.when, 0, now)
    const { data, error } = await db.from('broadcast_schedules').insert({ ...owner, ...message, ...rule }).select('id').single()
    if (error) throw new Error(error.message)
    return { kind: 'repeat' as const, id: (data as { id: string }).id }
  }

  const scheduled_at = await scheduledAtFor(db, accountId, input.when, now)
  const { data, error } = await db
    .from('broadcasts')
    .insert({ ...owner, ...message, scheduled_at, server_delivery: true, status: 'scheduled' })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { kind: 'later' as const, id: (data as { id: string }).id }
}

/** Matches a scheduled broadcast only while the sender has not picked it up. */
const unlocked = (now: Date) => `delivery_locked_at.is.null,delivery_locked_at.lt.${new Date(now.getTime() - DELIVERY_LOCK_STALE_MS).toISOString()}`

async function changeOne(db: SupabaseClient, accountId: string, id: string, values: Record<string, unknown> | null, now: Date) {
  const table = db.from('broadcasts')
  const change = values ? table.update(values) : table.delete()
  const { data, error } = await change.eq('id', id).eq('account_id', accountId).eq('status', 'scheduled').or(unlocked(now)).select('id')
  if (error) throw new Error(error.message)
  // Gone out (or going out) in the meantime.
  if (!data?.length) throw new ScheduleError('locked', 409)
}

export async function updateScheduled(db: SupabaseClient, accountId: string, id: string, input: ScheduleInput, now: Date = new Date()) {
  if (input.when?.mode !== 'later') throw new ScheduleError('invalid')
  await assertFeature(db, accountId, 'broadcast_scheduling')
  const message = await messageColumns(db, accountId, input)
  const scheduled_at = await scheduledAtFor(db, accountId, input.when, now)
  await changeOne(db, accountId, id, { ...message, scheduled_at, heads_up_sent_at: null }, now)
}

export async function sendScheduledNow(db: SupabaseClient, accountId: string, id: string, now: Date = new Date()) {
  await changeOne(db, accountId, id, { scheduled_at: now.toISOString() }, now)
}

export async function deleteScheduled(db: SupabaseClient, accountId: string, id: string, now: Date = new Date()) {
  await changeOne(db, accountId, id, null, now)
}

async function loadRepeat(db: SupabaseClient, accountId: string, id: string): Promise<ScheduleRow> {
  const { data } = await db.from('broadcast_schedules').select('*').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!data) throw new ScheduleError('not_found', 404)
  return data as ScheduleRow
}

async function saveRepeat(db: SupabaseClient, accountId: string, id: string, values: Record<string, unknown>) {
  const { error } = await db.from('broadcast_schedules').update(values).eq('id', id).eq('account_id', accountId)
  if (error) throw new Error(error.message)
}

export async function updateRepeat(db: SupabaseClient, accountId: string, id: string, input: ScheduleInput | CampaignRepeatInput, now: Date = new Date()) {
  if (input.when?.mode !== 'repeat') throw new ScheduleError('invalid')
  await assertFeature(db, accountId, 'broadcast_recurring')
  const current = await loadRepeat(db, accountId, id)
  // The channel is fixed when the repeat is made.
  const message =
    current.channel === 'email' || current.channel === 'sms'
      ? await campaignColumns(db, accountId, current.channel, input as CampaignRepeatInput)
      : await messageColumns(db, accountId, input as ScheduleInput)
  const rule = await repeatColumns(db, accountId, input.when, current.run_count, now)
  await saveRepeat(db, accountId, id, { ...message, ...rule, status: current.status === 'paused' ? 'paused' : 'active', heads_up_for: null })
}

export type RepeatAction = 'pause' | 'resume' | 'skip' | 'send_now'

/** Returns the id of the broadcast to send straight away, for 'send_now'. */
export async function actOnRepeat(db: SupabaseClient, accountId: string, id: string, action: RepeatAction, now: Date = new Date()): Promise<string | null> {
  const s = await loadRepeat(db, accountId, id)
  if (action === 'pause') {
    await saveRepeat(db, accountId, id, { status: 'paused' })
    return null
  }
  await assertFeature(db, accountId, 'broadcast_recurring')
  const campaign = s.channel === 'email' || s.channel === 'sms' ? s.channel : null
  if (campaign && !(await campaignChannelOpen(db, accountId, campaign))) throw new ScheduleError('unavailable', 403)
  if (action === 'send_now') {
    // An extra send of a campaign starts here: it only queues the messages.
    if (campaign) {
      const outcome = await runCampaignRepeat(db, s, now)
      if (outcome === 'template') throw new ScheduleError('template_missing')
      if (outcome === 'unavailable') throw new ScheduleError('unavailable', 403)
      if (outcome !== 'sent') throw new ScheduleError('no_contacts', 409)
      return null
    }
    await assertPlanSends(db, accountId)
    // An extra send: the timetable and the run count stay as they are.
    const { data, error } = await db.from('broadcasts').insert(broadcastFromSchedule(s, now.toISOString())).select('id').single()
    if (error) throw new Error(error.message)
    return (data as { id: string }).id
  }
  // Resume starts from now; skip starts after the run being skipped.
  const after = action === 'skip' && s.next_run_at ? new Date(s.next_run_at) : now
  const next = nextRun(ruleOf(s), after)
  await saveRepeat(db, accountId, id, {
    next_run_at: next?.toISOString() ?? null,
    status: !next ? 'ended' : action === 'resume' ? 'active' : s.status,
  })
  return null
}

export async function deleteRepeat(db: SupabaseClient, accountId: string, id: string) {
  await loadRepeat(db, accountId, id)
  await db.from('broadcasts').delete().eq('schedule_id', id).eq('account_id', accountId).eq('status', 'scheduled')
  const { error } = await db.from('broadcast_schedules').delete().eq('id', id).eq('account_id', accountId)
  if (error) throw new Error(error.message)
}
