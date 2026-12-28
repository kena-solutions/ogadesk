// Sends scheduled and repeating broadcasts. Run every minute by /api/broadcasts/cron with the service-role
// client, so every query here scopes by account itself.
//
//   1. warn the creator an hour before a send
//   2. turn a due repeat into an ordinary 'scheduled' broadcast (WhatsApp), or start its campaign (email, SMS)
//   3. start due broadcasts: pick the audience now, write the recipients, mark 'sending'
//   4. send pending recipients within a time budget; what is left goes on the next tick

import type { SupabaseClient } from '@supabase/supabase-js'

import { assertAccountNotSuspended, AccountSuspendedError } from '@/lib/auth/suspension'
import { assertFeature, FeatureLockedError } from '@/lib/billing/entitlements'
import { parseStoredAudience, resolveAudienceContacts, type AudienceConfig } from '@/lib/broadcast-audience'
import { zonedDayKey } from '@/lib/ai/usage-days'
import { runCampaignRepeat } from '@/lib/broadcasts/campaign-run'
import { loadResolveData, resolveVariables, type VariableMapping } from '@/lib/broadcasts/params'
import { addDays, monthDaysFor, nextRun, type Frequency, type RepeatRule } from '@/lib/broadcasts/schedule'
import { chunk, fetchAllPages } from '@/lib/supabase/paged-query'
import { BroadcastError, deliverBroadcast, finalizeBroadcastStatus } from '@/lib/whatsapp/broadcast-core'
import { claimBroadcastDelivery, planBroadcastResume, releaseBroadcastDelivery } from '@/lib/whatsapp/broadcast-resume'
import type { Contact } from '@/types'

const HEADS_UP_MS = 60 * 60_000
/** A repeat this late is skipped; a one-off this late is failed. */
export const REPEAT_GRACE_MS = 6 * 60 * 60_000
export const ONCE_GRACE_MS = 24 * 60 * 60_000
/** The cron call is cut off at 50 s. */
const BUDGET_MS = 40_000
/** Work after a response ("Send now") is cut off at about 30 s; the cron carries on from there. */
const AFTER_RESPONSE_BUDGET_MS = 20_000
const CONCURRENCY = 5

export interface ScheduleRow {
  id: string
  account_id: string
  user_id: string
  name: string
  /** Missing = WhatsApp. */
  channel?: 'whatsapp' | 'email' | 'sms'
  email_template_id?: string | null
  sms_template_id?: string | null
  email_sender_id?: string | null
  sms_sender_id?: string | null
  template_name: string
  template_language: string
  template_variables: Record<string, VariableMapping> | null
  header_media_url: string | null
  whatsapp_config_id: string | null
  audience_filter: unknown
  audience_contact_ids: string[] | null
  skip_recent_days: number | null
  frequency: Frequency
  weekdays: number[]
  month_day: number | null
  date_field_id: string | null
  days_before: number
  send_time: string
  timezone: string
  ends_on: string | null
  max_runs: number | null
  run_count: number
  status: 'active' | 'paused' | 'ended'
  next_run_at: string | null
  last_run_at: string | null
  heads_up_for: string | null
}

export interface ScheduledBroadcastRow {
  id: string
  account_id: string
  user_id: string
  name: string
  status: string
  scheduled_at: string | null
  schedule_id: string | null
  template_language: string
  template_variables: Record<string, VariableMapping> | null
  audience_filter: unknown
  audience_contact_ids: string[] | null
  skip_recent_days: number | null
  created_at: string
}

export const ruleOf = (s: ScheduleRow): RepeatRule => ({
  frequency: s.frequency,
  weekdays: s.weekdays ?? [],
  monthDay: s.month_day,
  time: s.send_time,
  timezone: s.timezone,
  endsOn: s.ends_on,
  maxRuns: s.max_runs,
  runCount: s.run_count,
})

/** The broadcast row for one run of a repeat. */
export function broadcastFromSchedule(s: ScheduleRow, scheduledAt: string) {
  return {
    account_id: s.account_id,
    user_id: s.user_id,
    name: s.name,
    template_name: s.template_name,
    template_language: s.template_language,
    template_variables: s.template_variables,
    header_media_url: s.header_media_url,
    whatsapp_config_id: s.whatsapp_config_id,
    audience_filter: s.audience_filter,
    audience_contact_ids: s.audience_contact_ids,
    skip_recent_days: s.skip_recent_days,
    schedule_id: s.id,
    scheduled_at: scheduledAt,
    server_delivery: true,
    status: 'scheduled',
  }
}

async function notify(db: SupabaseClient, accountId: string, userId: string, type: 'broadcast_upcoming' | 'broadcast_skipped', title: string, body: string) {
  const { error } = await db.from('notifications').insert({ account_id: accountId, user_id: userId, type, title, body })
  if (error) console.error('[broadcasts] notification failed:', error.message)
}

/** Contacts whose date field falls on the day this run is for. */
async function contactsOnDate(db: SupabaseClient, schedule: ScheduleRow, runAt: Date, contacts: Contact[]): Promise<Contact[]> {
  if (!schedule.date_field_id || contacts.length === 0) return []
  const wanted = new Set(monthDaysFor(addDays(zonedDayKey(runAt, schedule.timezone), schedule.days_before)))
  const { data: field } = await db
    .from('custom_fields')
    .select('field_type, field_options')
    .eq('id', schedule.date_field_id)
    .eq('account_id', schedule.account_id)
    .maybeSingle()
  if (!field) return []
  const f = field as { field_type: string; field_options: { include_time?: boolean } | null }
  const hasTime = f.field_type === 'datetime' || !!f.field_options?.include_time
  const values = await fetchAllPages<{ contact_id: string; value: string | null }>((from, to) =>
    db.from('contact_custom_values').select('contact_id, value').eq('custom_field_id', schedule.date_field_id!).order('id').range(from, to),
  )
  const ids = new Set<string>()
  for (const row of values) {
    if (!row.value) continue
    // A plain date is stored as midnight UTC: read it as written. A date with a time is a real instant.
    const day = hasTime && !Number.isNaN(Date.parse(row.value)) ? zonedDayKey(row.value, schedule.timezone) : row.value.slice(0, 10)
    if (wanted.has(day.slice(5))) ids.add(row.contact_id)
  }
  return contacts.filter((c) => ids.has(c.id))
}

interface AudienceSource {
  account_id: string
  audience_filter: unknown
  audience_contact_ids: string[] | null
  skip_recent_days: number | null
}

/** Who would receive it if it were sent now. */
export async function scheduledAudience(db: SupabaseClient, row: AudienceSource, schedule: ScheduleRow | null, runAt: Date): Promise<Contact[]> {
  const audience: AudienceConfig = { ...parseStoredAudience(row.audience_filter), contactIds: row.audience_contact_ids ?? undefined }
  const { data: account } = await db.from('accounts').select('broadcast_skip_unreachable').eq('id', row.account_id).maybeSingle()
  const contacts = await resolveAudienceContacts(db, audience, async () => [], {
    accountId: row.account_id,
    // "Unreachable" is what WhatsApp told us; it says nothing about email or SMS.
    skipUnreachable: (schedule?.channel ?? 'whatsapp') === 'whatsapp' && (account as { broadcast_skip_unreachable?: boolean } | null)?.broadcast_skip_unreachable === true,
    skipRecentDays: row.skip_recent_days,
  })
  return schedule?.frequency === 'contact_date' ? contactsOnDate(db, schedule, runAt, contacts) : contacts
}

async function loadSchedule(db: SupabaseClient, id: string | null): Promise<ScheduleRow | null> {
  if (!id) return null
  const { data } = await db.from('broadcast_schedules').select('*').eq('id', id).maybeSingle()
  return (data as ScheduleRow | null) ?? null
}

async function fail(db: SupabaseClient, row: { id: string; account_id: string; user_id: string; name: string }, reason: string) {
  await db.from('broadcast_recipients').update({ status: 'failed', error_message: reason }).eq('broadcast_id', row.id).eq('status', 'pending')
  await db.from('broadcasts').update({ status: 'failed', error_message: reason }).eq('id', row.id)
  await notify(db, row.account_id, row.user_id, 'broadcast_skipped', 'A broadcast was not sent', row.name)
}

export async function sendHeadsUps(db: SupabaseClient, now: Date): Promise<number> {
  const soon = new Date(now.getTime() + HEADS_UP_MS).toISOString()
  let sent = 0

  const { data: once } = await db
    .from('broadcasts')
    .select('*')
    .eq('server_delivery', true)
    .eq('status', 'scheduled')
    .is('heads_up_sent_at', null)
    .is('schedule_id', null)
    .gt('scheduled_at', now.toISOString())
    .lte('scheduled_at', soon)
    .limit(20)
  for (const row of (once ?? []) as ScheduledBroadcastRow[]) {
    const { data: claimed } = await db.from('broadcasts').update({ heads_up_sent_at: now.toISOString() }).eq('id', row.id).is('heads_up_sent_at', null).select('id')
    if (!claimed?.length) continue
    // Scheduled less than an hour or so ahead: the person knows.
    if (Date.parse(row.scheduled_at!) - Date.parse(row.created_at) < HEADS_UP_MS + 5 * 60_000) continue
    const count = (await scheduledAudience(db, row, null, new Date(row.scheduled_at!))).length
    await notify(db, row.account_id, row.user_id, 'broadcast_upcoming', 'A broadcast goes out within the hour', `${row.name} (${count})`)
    sent++
  }

  const { data: repeats } = await db
    .from('broadcast_schedules')
    .select('*')
    .eq('status', 'active')
    .gt('next_run_at', now.toISOString())
    .lte('next_run_at', soon)
    .limit(50)
  for (const s of (repeats ?? []) as ScheduleRow[]) {
    if (s.heads_up_for && Date.parse(s.heads_up_for) === Date.parse(s.next_run_at!)) continue
    const { data: claimed } = await db.from('broadcast_schedules').update({ heads_up_for: s.next_run_at }).eq('id', s.id).eq('next_run_at', s.next_run_at!).select('id')
    if (!claimed?.length) continue
    const count = (await scheduledAudience(db, s, s, new Date(s.next_run_at!))).length
    if (count === 0) continue
    await notify(db, s.account_id, s.user_id, 'broadcast_upcoming', 'A broadcast goes out within the hour', `${s.name} (${count})`)
    sent++
  }
  return sent
}

export async function materializeRepeats(db: SupabaseClient, now: Date): Promise<number> {
  const { data } = await db
    .from('broadcast_schedules')
    .select('*')
    .eq('status', 'active')
    .lte('next_run_at', now.toISOString())
    .order('next_run_at')
    .limit(50)
  let created = 0
  for (const s of (data ?? []) as ScheduleRow[]) {
    const due = s.next_run_at!
    const next = nextRun({ ...ruleOf(s), runCount: s.run_count + 1 }, now)
    // Only the tick that moves next_run_at forward creates the run.
    const { data: won } = await db
      .from('broadcast_schedules')
      .update({ next_run_at: next?.toISOString() ?? null, last_run_at: due, run_count: s.run_count + 1, status: next ? 'active' : 'ended' })
      .eq('id', s.id)
      .eq('status', 'active')
      .eq('next_run_at', due)
      .select('id')
    if (!won?.length) continue
    if (now.getTime() - Date.parse(due) > REPEAT_GRACE_MS) {
      await notify(db, s.account_id, s.user_id, 'broadcast_skipped', 'A broadcast was not sent', s.name)
      continue
    }
    if (s.channel === 'email' || s.channel === 'sms') {
      try {
        const outcome = await runCampaignRepeat(db, { ...s, run_count: s.run_count + 1 }, new Date(due))
        if (outcome === 'sent') created++
        else if (outcome !== 'no_dates') await notify(db, s.account_id, s.user_id, 'broadcast_skipped', 'A broadcast was not sent', s.name)
      } catch (err) {
        console.error('[broadcasts] could not run', s.id, err instanceof Error ? err.message : err)
        await notify(db, s.account_id, s.user_id, 'broadcast_skipped', 'A broadcast was not sent', s.name)
      }
      continue
    }
    const { error } = await db.from('broadcasts').insert(broadcastFromSchedule(s, due))
    if (error) console.error('[broadcasts] could not create the run of', s.id, error.message)
    else created++
  }
  return created
}

/** Takes one due 'scheduled' broadcast to 'sending'. The caller holds its delivery lock. */
async function start(db: SupabaseClient, row: ScheduledBroadcastRow, now: Date): Promise<boolean> {
  if (now.getTime() - Date.parse(row.scheduled_at!) > ONCE_GRACE_MS) {
    await fail(db, row, 'missed')
    return false
  }
  try {
    await assertAccountNotSuspended(db, row.account_id)
    await assertFeature(db, row.account_id, row.schedule_id ? 'broadcast_recurring' : 'broadcast_scheduling')
  } catch (err) {
    if (!(err instanceof AccountSuspendedError) && !(err instanceof FeatureLockedError)) throw err
    await fail(db, row, err instanceof FeatureLockedError ? 'feature_off' : err.message)
    return false
  }

  const schedule = await loadSchedule(db, row.schedule_id)
  const contacts = await scheduledAudience(db, row, schedule, new Date(row.scheduled_at!))
  if (contacts.length === 0) {
    // Nobody's date falls today: that is normal, not a failure.
    if (schedule?.frequency === 'contact_date') await db.from('broadcasts').delete().eq('id', row.id)
    else await fail(db, row, 'no_contacts')
    return false
  }

  const variables = row.template_variables ?? {}
  const data = await loadResolveData(db, {
    accountId: row.account_id,
    contactIds: contacts.map((c) => c.id),
    language: row.template_language,
    variables,
    now,
    run: schedule?.run_count,
  })
  // Left over from a tick that stopped half way; nothing has been sent while the status is 'scheduled'.
  await db.from('broadcast_recipients').delete().eq('broadcast_id', row.id)
  const recipients = contacts.map((c) => ({
    broadcast_id: row.id,
    contact_id: c.id,
    status: 'pending',
    template_params: resolveVariables(variables, c, data),
  }))
  for (const batch of chunk(recipients, 200)) {
    const { error } = await db.from('broadcast_recipients').insert(batch)
    if (error) throw new Error(`Could not save the recipients: ${error.message}`)
  }

  // The database checks the monthly limits on this change.
  const { error } = await db.from('broadcasts').update({ status: 'sending', total_recipients: contacts.length, error_message: null }).eq('id', row.id)
  if (error) {
    if (!error.message.includes('plan_limit:')) throw new Error(error.message)
    await db.from('broadcast_recipients').delete().eq('broadcast_id', row.id)
    await fail(db, row, error.message)
    return false
  }
  return true
}

export async function startDue(db: SupabaseClient, now: Date, opts: { onlyId?: string; deadline?: number } = {}): Promise<number> {
  let query = db
    .from('broadcasts')
    .select('id, account_id')
    .eq('server_delivery', true)
    .eq('status', 'scheduled')
    .lte('scheduled_at', now.toISOString())
  if (opts.onlyId) query = query.eq('id', opts.onlyId)
  const { data } = await query.order('scheduled_at').limit(20)

  let started = 0
  for (const { id, account_id } of (data ?? []) as { id: string; account_id: string }[]) {
    if (opts.deadline && Date.now() >= opts.deadline) break
    if (!(await claimBroadcastDelivery(db, account_id, id))) continue
    try {
      // Read again under the lock: it may have been edited or already started.
      const { data: row } = await db.from('broadcasts').select('*').eq('id', id).eq('status', 'scheduled').lte('scheduled_at', now.toISOString()).maybeSingle()
      if (row && (await start(db, row as ScheduledBroadcastRow, now))) started++
    } catch (err) {
      // Left 'scheduled', so the next tick tries again (until it is too late).
      console.error('[broadcasts] could not start', id, err instanceof Error ? err.message : err)
    } finally {
      await releaseBroadcastDelivery(db, id)
    }
  }
  return started
}

const PERMANENT = new Set(['whatsapp_not_configured', 'ambiguous_connection', 'template_malformed'])

export async function continueSending(db: SupabaseClient, deadline: number, opts: { onlyId?: string } = {}): Promise<number> {
  let query = db.from('broadcasts').select('id, account_id, user_id, name').eq('server_delivery', true).eq('status', 'sending')
  if (opts.onlyId) query = query.eq('id', opts.onlyId)
  // Least recently touched first, so one large send does not starve the rest.
  const { data } = await query.order('updated_at').limit(20)

  let passes = 0
  for (const row of (data ?? []) as { id: string; account_id: string; user_id: string; name: string }[]) {
    if (Date.now() >= deadline) break
    if (!(await claimBroadcastDelivery(db, row.account_id, row.id))) continue
    try {
      const { plan } = await planBroadcastResume(db, row.account_id, row.id, 'pending')
      await deliverBroadcast(db, plan, { deadline, concurrency: CONCURRENCY, keepRateLimited: true })
      passes++
    } catch (err) {
      if (err instanceof BroadcastError && err.code === 'nothing_to_resume') await finalizeBroadcastStatus(db, row.id)
      else if (err instanceof AccountSuspendedError || (err instanceof BroadcastError && PERMANENT.has(err.code))) await fail(db, row, err.message)
      else console.error('[broadcasts] sending failed for', row.id, err instanceof Error ? err.message : err)
    } finally {
      await releaseBroadcastDelivery(db, row.id)
    }
  }
  return passes
}

export async function runBroadcastTick(db: SupabaseClient, now: Date = new Date()) {
  const deadline = Date.now() + BUDGET_MS
  const step = async (name: string, run: () => Promise<number>) => {
    try {
      return await run()
    } catch (err) {
      console.error(`[broadcasts] ${name} failed:`, err instanceof Error ? err.message : err)
      return 0
    }
  }
  const reminded = await step('heads-up', () => sendHeadsUps(db, now))
  const created = await step('repeats', () => materializeRepeats(db, now))
  const started = await step('start', () => startDue(db, now, { deadline }))
  const passes = await step('send', () => continueSending(db, deadline))
  return { reminded, created, started, passes }
}

/** "Send now" from the app: don't wait for the next minute. */
export async function runOne(db: SupabaseClient, broadcastId: string): Promise<void> {
  const deadline = Date.now() + AFTER_RESPONSE_BUDGET_MS
  await startDue(db, new Date(), { onlyId: broadcastId, deadline })
  await continueSending(db, deadline, { onlyId: broadcastId })
}
