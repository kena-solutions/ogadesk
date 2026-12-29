import type { SupabaseClient } from '@supabase/supabase-js'

import { pickHandoffRecipients } from '@/lib/ai/handoff-notify'
import { EmailDomainError } from '@/lib/channels/email/domains'
import { queueChatUnseenEmail } from '@/lib/email/queue'
import { wants } from '@/lib/notifications/prefs'
import { OFFLINE_AFTER_MS } from '@/lib/presence'
import type { EmailTemplate } from '@/lib/templates/email-templates'
import { deliverTemplateEmail } from '@/lib/templates/email-test'

import { reachableTeammates } from './online'

// Live chat, when the other person is not there to see a message: the first message is emailed at once, more
// messages wait for a reminder, and the gap between reminders doubles (5, 10, 20, 40, 80 minutes, then 4 hours) for at
// most six emails in a row. A streak ends when the person comes back (they reply, or the visitor writes / reconnects).
// Every function here is best-effort: a failed alert is logged and never breaks the chat.

export type Audience = 'team' | 'visitor'

const TABLE = 'chat_offline_alerts'
export const GAPS_MIN = [5, 10, 20, 40, 80]
export const CAP_MIN = 240
export const MAX_ALERTS = 6

/** How long to wait after the `sent`-th email before the next one. */
export const gapMs = (sent: number): number => (GAPS_MIN[sent - 1] ?? CAP_MIN) * 60_000

export interface StreakRow { streak: number; pending: number; next_alert_at: string }

/** first: nothing yet, email now. send: a reminder is due. hold: wait. stop: the six emails are used. */
export function decide(row: StreakRow | null, now: Date): 'first' | 'send' | 'hold' | 'stop' {
  if (!row) return 'first'
  if (row.streak >= MAX_ALERTS) return 'stop'
  return now.getTime() >= new Date(row.next_alert_at).getTime() ? 'send' : 'hold'
}

export interface AlertInfo { streak: number; count: number; preview: string }
type Send = (info: AlertInfo) => Promise<unknown>

/** A message to show in an email: one line, no markup, short. */
export const previewOf = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 140) || '[image]'

interface Key { accountId: string; conversationId: string; audience: Audience }

/**
 * One more message nobody has seen. Sends the email when it is the first or a reminder is due; otherwise counts it for
 * the next reminder. Several requests at once cannot both send: the row is claimed first.
 */
export async function noteUnseen(db: SupabaseClient, k: Key & { preview: string; now?: Date }, send: Send): Promise<'sent' | 'held' | 'stopped'> {
  const now = k.now ?? new Date()
  const { data } = await db.from(TABLE).select('streak, pending, next_alert_at').eq('conversation_id', k.conversationId).eq('audience', k.audience).maybeSingle()
  const row = (data as StreakRow | null) ?? null
  const verdict = decide(row, now)
  if (verdict === 'first') {
    const { data: inserted } = await db.from(TABLE).upsert(
      { conversation_id: k.conversationId, audience: k.audience, account_id: k.accountId, streak: 1, pending: 0, preview: k.preview, last_alert_at: now.toISOString(), next_alert_at: new Date(now.getTime() + gapMs(1)).toISOString() },
      { onConflict: 'conversation_id,audience', ignoreDuplicates: true },
    ).select('conversation_id')
    if (!inserted?.length) return 'held'
    await send({ streak: 1, count: 1, preview: k.preview })
    return 'sent'
  }
  if (!row) return 'held'
  if (verdict === 'hold' || verdict === 'stop') {
    await db.from(TABLE).update({ pending: row.pending + 1, preview: k.preview }).eq('conversation_id', k.conversationId).eq('audience', k.audience)
    return verdict === 'stop' ? 'stopped' : 'held'
  }
  const claimed = await claim(db, k, row, k.preview, now)
  if (!claimed) return 'held'
  await send({ streak: row.streak + 1, count: row.pending + 1, preview: k.preview })
  return 'sent'
}

/** Moves a due streak on to its next email. False when another run got there first. */
async function claim(db: SupabaseClient, k: Key, row: StreakRow, preview: string, now: Date): Promise<boolean> {
  const { data } = await db.from(TABLE)
    .update({ streak: row.streak + 1, pending: 0, preview, last_alert_at: now.toISOString(), next_alert_at: new Date(now.getTime() + gapMs(row.streak + 1)).toISOString() })
    .eq('conversation_id', k.conversationId).eq('audience', k.audience).eq('streak', row.streak).eq('next_alert_at', row.next_alert_at)
    .select('conversation_id')
  return (data?.length ?? 0) > 0
}

/** The person is back: the next unseen message starts a new streak with an email at once. */
export async function resetStreak(db: SupabaseClient, conversationId: string, audience: Audience): Promise<void> {
  try {
    await db.from(TABLE).delete().eq('conversation_id', conversationId).eq('audience', audience)
  } catch (err) {
    console.error('[chat alerts] reset failed:', err instanceof Error ? err.message : err)
  }
}

// ---- the team side ----------------------------------------------------------------------------------------------

interface Handlers { assignee: string | null; handlers: string[]; recipients: string[] }

/** Who should see a chat: its assignee, else everyone who handles chats; who gets the email: the assignee, else owner and admins. */
async function whoSees(db: SupabaseClient, accountId: string, conversationId: string): Promise<Handlers> {
  const [{ data: conv }, { data: acct }, { data: members }] = await Promise.all([
    db.from('conversations').select('assigned_agent_id').eq('id', conversationId).maybeSingle(),
    db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle(),
    db.from('workspace_members').select('user_id, account_role').eq('account_id', accountId).in('account_role', ['owner', 'admin', 'agent']),
  ])
  const assignee = (conv as { assigned_agent_id: string | null } | null)?.assigned_agent_id ?? null
  const rows = (members ?? []) as { user_id: string; account_role: string }[]
  const handlers = assignee ? [assignee] : rows.map((m) => m.user_id)
  const recipients = pickHandoffRecipients({ assignee, pool: [], ownerId: (acct as { owner_user_id: string | null } | null)?.owner_user_id ?? null, adminIds: rows.filter((m) => m.account_role === 'owner' || m.account_role === 'admin').map((m) => m.user_id) })
  return { assignee, handlers, recipients }
}

/** True when someone who can answer this chat has the dashboard open right now. */
export async function teamCanSee(db: SupabaseClient, accountId: string, conversationId: string, now = Date.now()): Promise<boolean> {
  const { handlers } = await whoSees(db, accountId, conversationId)
  if (handlers.length === 0) return false
  const { data } = await db.from('member_presence').select('user_id, status, last_seen_at').eq('account_id', accountId).in('user_id', handlers).gte('last_seen_at', new Date(now - OFFLINE_AFTER_MS).toISOString())
  return reachableTeammates((data ?? []) as { user_id: string; status: string; last_seen_at: string }[], now).length > 0
}

/** Emails the people who should see the chat. A person who switched the alert off is left out. */
export async function alertTeam(db: SupabaseClient, ctx: { accountId: string; conversationId: string; contactId: string | null }, info: AlertInfo): Promise<number> {
  const { recipients } = await whoSees(db, ctx.accountId, ctx.conversationId)
  if (recipients.length === 0) return 0
  const [{ data: profiles }, { data: contact }] = await Promise.all([
    db.from('profiles').select('user_id, notification_prefs').in('user_id', recipients),
    ctx.contactId ? db.from('contacts').select('name, email, phone').eq('id', ctx.contactId).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const prefs = new Map(((profiles ?? []) as { user_id: string; notification_prefs: unknown }[]).map((p) => [p.user_id, p.notification_prefs]))
  const c = contact as { name: string | null; email: string | null; phone: string | null } | null
  const who = c?.name || c?.email || c?.phone || ''
  let emailed = 0
  for (const userId of recipients) {
    if (!wants(prefs.get(userId), 'chat_unseen', 'email')) continue
    if (await queueChatUnseenEmail(db, ctx.accountId, userId, { conversationId: ctx.conversationId, step: info.streak, contact: who, preview: info.preview, count: info.count }).catch(() => false)) emailed++
  }
  return emailed
}

// ---- the visitor side -------------------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** What the visitor is emailed: the reply, and that replying to the email carries on the chat. */
function visitorTemplate(): EmailTemplate {
  return {
    id: 'chat-reply', name: 'Chat reply', status: 'ready', issues: [], review_note: null, editor: 'html', category: 'transactional', updated_at: '',
    subject: 'New reply from {{param.business}}',
    preview_text: '{{param.preview}}',
    body: '{{param.lead}}:\n\n{{param.preview}}\n\nReply to this email to continue the conversation.',
    html: `<p>${esc('Hi,')}</p><p>{{param.lead}}:</p><blockquote style="margin:0 0 16px;padding:8px 14px;border-left:3px solid #ccc">{{param.preview}}</blockquote><p>Reply to this email to continue the conversation.</p>`,
    blocks: null, mailbox_id: null, email_sender_id: null, sender_name: null, params: [],
  } as EmailTemplate
}

/** Emails the visitor a teammate's reply they were not there to read. Skipped when they gave no address or are blocked. */
export async function alertVisitor(db: SupabaseClient, ctx: { accountId: string; conversationId: string; contactId: string | null; agentName: string | null }, info: AlertInfo): Promise<boolean> {
  if (!ctx.contactId) return false
  const [{ data: contact }, { data: account }] = await Promise.all([
    db.from('contacts').select('email, blocked_at').eq('id', ctx.contactId).eq('account_id', ctx.accountId).maybeSingle(),
    db.from('accounts').select('name').eq('id', ctx.accountId).maybeSingle(),
  ])
  const c = contact as { email: string | null; blocked_at: string | null } | null
  const to = c?.email?.trim()
  if (!to || c?.blocked_at) return false
  const business = ((account as { name?: string } | null)?.name ?? '').trim() || 'us'
  const agent = ctx.agentName?.trim() || business
  const lead = info.count > 1 ? `${agent} sent you ${info.count} new messages` : `${agent} replied to your chat`
  try {
    await deliverTemplateEmail(db, ctx.accountId, visitorTemplate(), to, { keys: [`chat-visitor:${ctx.conversationId}:${info.streak}`], subjectPrefix: '', params: { business, lead, preview: info.preview } })
    return true
  } catch (err) {
    // No connected email, no allowance left, provider down: the chat is unaffected.
    if (!(err instanceof EmailDomainError)) console.error('[chat alerts] visitor email failed:', err instanceof Error ? err.message : err)
    return false
  }
}

// ---- reminders for messages nobody wrote after -------------------------------------------------------------------

interface DueRow { conversation_id: string; audience: Audience; account_id: string; streak: number; pending: number; preview: string | null; next_alert_at: string }

/** Sends every reminder that has come due (run by the five-minute cron), then tidies old rows. */
export async function runChatAlertReminders(db: SupabaseClient, opts: { now?: Date; limit?: number } = {}): Promise<{ due: number; sent: number }> {
  const now = opts.now ?? new Date()
  const { data, error } = await db.from(TABLE)
    .select('conversation_id, audience, account_id, streak, pending, preview, next_alert_at')
    .gt('pending', 0).lt('streak', MAX_ALERTS).lte('next_alert_at', now.toISOString())
    .order('next_alert_at').limit(opts.limit ?? 50)
  if (error) {
    console.error('[chat alerts] listing due reminders failed:', error.message)
    return { due: 0, sent: 0 }
  }
  const rows = (data ?? []) as DueRow[]
  let sent = 0
  for (const r of rows) {
    try {
      const k = { accountId: r.account_id, conversationId: r.conversation_id, audience: r.audience }
      const { data: conv } = await db.from('conversations').select('contact_id').eq('id', r.conversation_id).maybeSingle()
      const contactId = (conv as { contact_id: string | null } | null)?.contact_id ?? null
      // Someone has the dashboard open now: they will see it, so the streak is over.
      if (r.audience === 'team' && (await teamCanSee(db, r.account_id, r.conversation_id, now.getTime()))) {
        await resetStreak(db, r.conversation_id, 'team')
        continue
      }
      if (!(await claim(db, k, r, r.preview ?? '', now))) continue
      const info = { streak: r.streak + 1, count: r.pending, preview: r.preview ?? '' }
      if (r.audience === 'team') await alertTeam(db, { accountId: r.account_id, conversationId: r.conversation_id, contactId }, info)
      else await alertVisitor(db, { accountId: r.account_id, conversationId: r.conversation_id, contactId, agentName: null }, info)
      sent++
    } catch (err) {
      console.error('[chat alerts] reminder failed:', err instanceof Error ? err.message : err)
    }
  }
  await db.from(TABLE).delete().lt('created_at', new Date(now.getTime() - 7 * 86_400_000).toISOString()).then(undefined, () => undefined)
  return { due: rows.length, sent }
}

// ---- the two places a chat message is written -------------------------------------------------------------------

/** A visitor wrote: the visitor is plainly there, and if no teammate is online the team is emailed. */
export async function onVisitorMessage(db: SupabaseClient, a: { accountId: string; conversationId: string; contactId: string; text: string | null }): Promise<void> {
  try {
    await resetStreak(db, a.conversationId, 'visitor')
    if (await teamCanSee(db, a.accountId, a.conversationId)) return
    await noteUnseen(db, { accountId: a.accountId, conversationId: a.conversationId, audience: 'team', preview: previewOf(a.text) }, (info) =>
      alertTeam(db, { accountId: a.accountId, conversationId: a.conversationId, contactId: a.contactId }, info))
  } catch (err) {
    console.error('[chat alerts] visitor message failed:', err instanceof Error ? err.message : err)
  }
}

/**
 * A teammate replied: the team side is seen to. `delivered` is how many of the visitor's open pages got it; none means
 * they are gone, so they are emailed (when they gave an address). An automatic reply never emails anyone.
 */
export async function onTeammateReply(db: SupabaseClient, a: { accountId: string; conversationId: string; teammateId: string; text: string | null; delivered: number }): Promise<void> {
  try {
    await resetStreak(db, a.conversationId, 'team')
    if (a.delivered > 0) return void (await resetStreak(db, a.conversationId, 'visitor'))
    const [{ data: conv }, { data: member }] = await Promise.all([
      db.from('conversations').select('contact_id').eq('id', a.conversationId).maybeSingle(),
      db.from('workspace_members').select('full_name').eq('account_id', a.accountId).eq('user_id', a.teammateId).maybeSingle(),
    ])
    const contactId = (conv as { contact_id: string | null } | null)?.contact_id ?? null
    const agentName = ((member as { full_name?: string | null } | null)?.full_name ?? '').trim().split(/\s+/)[0] || null
    await noteUnseen(db, { accountId: a.accountId, conversationId: a.conversationId, audience: 'visitor', preview: previewOf(a.text) }, (info) =>
      alertVisitor(db, { accountId: a.accountId, conversationId: a.conversationId, contactId, agentName }, info))
  } catch (err) {
    console.error('[chat alerts] teammate reply failed:', err instanceof Error ? err.message : err)
  }
}
