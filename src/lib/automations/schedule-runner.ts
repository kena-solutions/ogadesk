import type { SupabaseClient } from '@supabase/supabase-js'

import { nextRun } from '@/lib/broadcasts/schedule'

import { claimPendingExecution, resumePendingExecution, type AutomationContext } from './engine'
import { MAX_SCHEDULE_CONTACTS, scheduleAudience, scheduleRule, type ScheduleAudience } from './trigger-config'

// ============================================================
// Scheduled automations, run every minute: work out when each is next due, and when it is, queue one row per
// contact of its audience; then start queued rows until the time box is used up. Service-role client, so
// every query is scoped by account_id.
// ============================================================

interface Scheduled {
  id: string
  account_id: string
  user_id: string
  trigger_config: Record<string, unknown>
  next_run_at: string | null
  updated_at: string
}

export interface AudienceMember {
  contactId: string
  conversationId?: string
  channel?: AutomationContext['channel']
}

const PAGE = 500
const CHUNK = 200
const DAY_MS = 24 * 60 * 60 * 1000

const chunks = <T>(list: T[]): T[][] => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK))

/** Drops blocked contacts and those a lower plan archived. */
async function reachable(db: SupabaseClient, accountId: string, members: AudienceMember[]): Promise<AudienceMember[]> {
  const ok = new Set<string>()
  for (const part of chunks(members)) {
    const { data, error } = await db
      .from('contacts')
      .select('id')
      .eq('account_id', accountId)
      .in('id', part.map((m) => m.contactId))
      .is('blocked_at', null)
      .is('plan_archived_at', null)
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as { id: string }[]) ok.add(r.id)
  }
  return members.filter((m) => ok.has(m.contactId))
}

/** A quiet chat is handled once: not again until the customer writes. */
async function notYetRun(
  db: SupabaseClient,
  automationId: string,
  members: (AudienceMember & { lastInboundAt: string | null })[],
): Promise<AudienceMember[]> {
  const lastRun = new Map<string, number>()
  for (const part of chunks(members)) {
    const { data, error } = await db
      .from('automation_logs')
      .select('contact_id, created_at')
      .eq('automation_id', automationId)
      .in('contact_id', part.map((m) => m.contactId))
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as { contact_id: string; created_at: string }[]) {
      lastRun.set(r.contact_id, Math.max(lastRun.get(r.contact_id) ?? 0, Date.parse(r.created_at)))
    }
  }
  return members.filter((m) => {
    const ran = lastRun.get(m.contactId)
    return ran === undefined || (m.lastInboundAt !== null && Date.parse(m.lastInboundAt) > ran)
  })
}

/** One page of the audience before filtering, and whether there is another. */
async function audiencePage(
  db: SupabaseClient,
  automation: Pick<Scheduled, 'id' | 'account_id'>,
  audience: ScheduleAudience,
  offset: number,
  now: Date,
): Promise<{ members: AudienceMember[]; more: boolean }> {
  const accountId = automation.account_id

  if (audience.type === 'segment') {
    const { data: segment, error: segError } = await db.from('segments').select('filter').eq('id', audience.segment_id).eq('account_id', accountId).maybeSingle()
    if (segError) throw new Error(segError.message)
    if (!segment) return { members: [], more: false }
    const { data, error } = await db.rpc('filter_contacts', {
      p_filter: (segment as { filter: unknown }).filter,
      p_search: null,
      p_limit: PAGE,
      p_offset: offset,
      p_sort_field: null,
      p_sort_dir: 'desc',
      p_account_id: accountId,
    })
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as { contact: { id: string } }[]
    return { members: rows.map((r) => ({ contactId: r.contact.id })), more: rows.length === PAGE }
  }

  if (audience.type === 'tag') {
    const { data, error } = await db
      .from('contact_tags')
      .select('contact_id, contacts!inner(account_id)')
      .in('tag_id', audience.tag_ids)
      .eq('contacts.account_id', accountId)
      .order('contact_id')
      .range(offset, offset + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as { contact_id: string }[]
    return { members: rows.map((r) => ({ contactId: r.contact_id })), more: rows.length === PAGE }
  }

  const { data, error } = await db
    .from('conversations')
    .select('id, contact_id, channel, last_inbound_at')
    .eq('account_id', accountId)
    .neq('status', 'closed')
    .in('channel', audience.channels)
    .lt('last_message_at', new Date(now.getTime() - audience.quiet_days * DAY_MS).toISOString())
    .order('last_message_at', { ascending: false })
    .range(offset, offset + PAGE - 1)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as { id: string; contact_id: string; channel: AutomationContext['channel']; last_inbound_at: string | null }[]
  const members = rows.map((r) => ({ contactId: r.contact_id, conversationId: r.id, channel: r.channel, lastInboundAt: r.last_inbound_at }))
  return { members: await notYetRun(db, automation.id, members), more: rows.length === PAGE }
}

/** Who a run is for: each contact once, at most MAX_SCHEDULE_CONTACTS. */
export async function resolveAudience(
  db: SupabaseClient,
  automation: Pick<Scheduled, 'id' | 'account_id'>,
  audience: ScheduleAudience,
  now: Date = new Date(),
): Promise<AudienceMember[]> {
  const seen = new Set<string>()
  const out: AudienceMember[] = []
  for (let offset = 0; out.length < MAX_SCHEDULE_CONTACTS; offset += PAGE) {
    const page = await audiencePage(db, automation, audience, offset, now)
    const fresh = page.members.filter((m) => !seen.has(m.contactId) && Boolean(seen.add(m.contactId)))
    out.push(...(await reachable(db, automation.account_id, fresh)))
    if (!page.more) break
  }
  return out.slice(0, MAX_SCHEDULE_CONTACTS)
}

async function queueRun(db: SupabaseClient, automation: Scheduled, audience: ScheduleAudience, now: Date): Promise<number> {
  const members = await resolveAudience(db, automation, audience, now)
  for (const part of chunks(members)) {
    const { error } = await db.from('automation_pending_executions').insert(
      part.map((m) => ({
        automation_id: automation.id,
        account_id: automation.account_id,
        user_id: automation.user_id,
        contact_id: m.contactId,
        next_step_position: 0,
        status: 'queued',
        run_at: now.toISOString(),
        context: { scheduled_start: true, conversation_id: m.conversationId, channel: m.channel },
      })),
    )
    if (error) throw new Error(error.message)
  }
  return members.length
}

/** Fills in missing run times and queues the runs that are due. Returns how many contacts were queued. */
export async function planSchedules(db: SupabaseClient, now: Date = new Date()): Promise<number> {
  const { data, error } = await db
    .from('automations')
    .select('id, account_id, user_id, trigger_config, next_run_at, updated_at')
    .eq('trigger_type', 'time_based')
    .eq('is_active', true)
    .or(`next_run_at.is.null,next_run_at.lte.${now.toISOString()}`)
    .limit(100)
  if (error) throw new Error(error.message)

  let queued = 0
  for (const a of (data ?? []) as Scheduled[]) {
    const rule = scheduleRule(a.trigger_config)
    const audience = scheduleAudience(a.trigger_config)
    if (!rule || !audience) continue
    try {
      if (!a.next_run_at) {
        // Counted from the last change, so a time a few minutes after saving is not skipped.
        const first = nextRun(rule, new Date(a.updated_at))
        await db.from('automations').update({ next_run_at: first?.toISOString() ?? null }).eq('id', a.id).is('next_run_at', null)
        continue
      }
      // Claimed by moving the time on, so two overlapping ticks queue it once.
      const { data: claimed } = await db
        .from('automations')
        .update({ next_run_at: nextRun(rule, now)?.toISOString() ?? null })
        .eq('id', a.id)
        .eq('next_run_at', a.next_run_at)
        .select('id')
        .maybeSingle()
      if (claimed) queued += await queueRun(db, a, audience, now)
    } catch (err) {
      console.error('[automations] schedule failed:', a.id, err instanceof Error ? err.message : err)
    }
  }
  return queued
}

/** Starts queued runs until `deadline` (epoch ms). Returns how many were started. */
export async function drainQueued(db: SupabaseClient, deadline: number): Promise<number> {
  let started = 0
  while (Date.now() < deadline) {
    const { data, error } = await db
      .from('automation_pending_executions')
      .select('*')
      .eq('status', 'queued')
      .order('run_at', { ascending: true })
      .limit(20)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as Parameters<typeof resumePendingExecution>[0][]
    if (rows.length === 0) break
    for (const row of rows) {
      if (Date.now() >= deadline) break
      if (!(await claimPendingExecution(row.id, new Date(), 'queued'))) continue
      await resumePendingExecution(row)
      started++
    }
  }
  return started
}
