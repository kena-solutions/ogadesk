import type { SupabaseClient } from '@supabase/supabase-js'
import { enqueueOnce } from '@/lib/crm/outbox'
import { isEmailEnabled } from '@/lib/crm/registry'
import { scheduleFlush } from '@/lib/crm'
import type { EmailMessage } from '@/lib/crm/types'
import { getEntitlements } from '@/lib/billing/entitlements'
import { renderEmail, type TemplateStatusVars } from './render'
import { platformSender } from './platform'

/** The default sender set in the admin console (falls back to EMAIL_FROM_* while it is not set). */
export async function sender(): Promise<EmailMessage['from'] | null> {
  const s = await platformSender()
  return s ? { email: s.email, name: s.name } : null
}

export async function person(db: SupabaseClient, userId: string) {
  const { data } = await db.from('profiles').select('full_name, email, locale').eq('user_id', userId).maybeSingle()
  if (!data?.email) return null
  return { email: String(data.email).toLowerCase(), name: String(data.full_name ?? '').trim().split(/\s+/)[0] ?? '', locale: (data.locale as string | null) ?? null }
}

export async function ownerUserId(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data } = await db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle()
  return (data?.owner_user_id as string | null) ?? null
}

export async function queue(db: SupabaseClient, message: EmailMessage, key: string, ids: { userId?: string | null; accountId?: string | null }): Promise<boolean> {
  const queued = await enqueueOnce(db, {
    kind: 'email',
    userId: ids.userId ?? null,
    accountId: ids.accountId ?? null,
    dedupeKey: key,
    payload: message as unknown as Record<string, unknown>,
  })
  if (queued) scheduleFlush()
  return queued
}

/** The welcome email, once per person, tailored to what they said they will use. */
export async function queueWelcomeEmail(db: SupabaseClient, userId: string, accountId: string): Promise<boolean> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return false
  const who = await person(db, userId)
  if (!who) return false
  const { data: account } = await db.from('accounts').select('use_cases').eq('id', accountId).maybeSingle()
  const rendered = await renderEmail('welcome', who.locale, { name: who.name, useCases: (account?.use_cases as string[] | null) ?? [] })
  return queue(
    db,
    { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['welcome'] },
    `once:welcome:${userId}`,
    { userId, accountId },
  )
}

/** Tell the workspace owner they are at 80% / 100% of this month's allowance. */
export async function queueQuotaEmail(
  db: SupabaseClient,
  accountId: string,
  level: 80 | 100,
  month: string,
  used: number,
  limit: number,
): Promise<boolean> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return false
  const userId = await ownerUserId(db, accountId)
  const who = userId ? await person(db, userId) : null
  if (!userId || !who) return false
  const { planName } = await getEntitlements(db, accountId)
  const kind = level === 100 ? 'quota_100' : 'quota_80'
  const rendered = await renderEmail(kind, who.locale, { name: who.name, planName, used, limit })
  return queue(
    db,
    { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: [kind] },
    `once:email_${kind}:${accountId}:${month}`,
    { userId, accountId },
  )
}

/**
 * "Your trial started" / "Your trial is ending" / "Your trial ended", to the workspace owner. `onceId` makes each
 * one go out once: the end date for started, the date for the daily countdown, the day it ended for ended.
 */
export async function queueTrialEmail(
  db: SupabaseClient,
  accountId: string,
  kind: 'trial_started' | 'trial_ending' | 'trial_ended',
  planName: string,
  onceId: string,
  days?: number,
  extra: { isDefault?: boolean; action?: 'fallback' | 'block'; fallbackPlan?: string } = {},
): Promise<boolean> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return false
  const userId = await ownerUserId(db, accountId)
  const who = userId ? await person(db, userId) : null
  if (!userId || !who) return false
  const rendered = await renderEmail(kind, who.locale, { name: who.name, planName, days, ...extra })
  return queue(
    db,
    { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: [kind] },
    `once:email_${kind}:${accountId}:${onceId}`,
    { userId, accountId },
  )
}

/**
 * "Your WhatsApp template was approved / rejected / paused ..." to each owner and admin of the workspace, in their
 * own language. Deduped per person, template and outcome within a 30 minute window, so a webhook that Meta redelivers
 * does not email twice but a template rejected again after a fix does.
 */
export async function queueTemplateStatusEmails(
  db: SupabaseClient,
  accountId: string,
  info: { templateId: string; template: string; status: TemplateStatusVars['status']; number?: string | null; reason?: string | null },
): Promise<number> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return 0
  const { data } = await db.from('account_members').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin'])
  const bucket = Math.floor(Date.now() / (30 * 60_000))
  let queued = 0
  for (const m of (data ?? []) as { user_id: string }[]) {
    const who = await person(db, m.user_id)
    if (!who) continue
    const rendered = await renderEmail('template_status', who.locale, { name: who.name, template: info.template, status: info.status, number: info.number, reason: info.reason })
    const ok = await queue(
      db,
      { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['template_status'] },
      `once:email_template_status:${info.templateId}:${info.status}:${m.user_id}:${bucket}`,
      { userId: m.user_id, accountId },
    )
    if (ok) queued += 1
  }
  return queued
}

/**
 * "Your WhatsApp Business number is connected" to each owner and admin of the workspace, in their own language.
 * Sent after every successful connection, reconnects included: `connected_at` changes each time, so it keys the send.
 */
export async function queueWhatsAppConnectedEmails(db: SupabaseClient, accountId: string, configId: string): Promise<number> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return 0
  const { data: config } = await db
    .from('whatsapp_config')
    .select('display_phone_number, verified_name, label, phone_number_id, connected_at')
    .eq('id', configId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!config) return 0
  const title = config.verified_name || config.label
  const phone = config.display_phone_number || config.phone_number_id
  const number = title ? `${title} (${phone})` : String(phone)
  const { data } = await db.from('account_members').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin'])
  let queued = 0
  for (const m of (data ?? []) as { user_id: string }[]) {
    const who = await person(db, m.user_id)
    if (!who) continue
    const rendered = await renderEmail('whatsapp_connected', who.locale, { name: who.name, number })
    const ok = await queue(
      db,
      { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['whatsapp_connected'] },
      `once:email_whatsapp_connected:${configId}:${config.connected_at}:${m.user_id}`,
      { userId: m.user_id, accountId },
    )
    if (ok) queued += 1
  }
  return queued
}

/**
 * "Your Facebook ads are connected", naming the newly paired Pages and ad accounts, to the workspace owner and to the
 * admin who connected them when that is someone else. Never throws: the connection must not fail over an email.
 */
export async function queueAdsConnectedEmails(
  db: SupabaseClient,
  accountId: string,
  integrationId: string,
  actorUserId: string,
  added: { page_id: string; page_name: string; ad_account_id: string; ad_account_name: string }[],
): Promise<number> {
  try {
    const from = await sender()
    if (!added.length || !(await isEmailEnabled()) || !from) return 0
    const owner = await ownerUserId(db, accountId)
    const pairs = added.map((l) => `${l.page_name} → ${l.ad_account_name}`)
    const what = added.map((l) => `${l.page_id}-${l.ad_account_id}`).sort().join(',')
    const bucket = Math.floor(Date.now() / (30 * 60_000))
    let queued = 0
    for (const userId of new Set([owner, actorUserId])) {
      const who = userId ? await person(db, userId) : null
      if (!userId || !who) continue
      const rendered = await renderEmail('ads_connected', who.locale, { name: who.name, pairs })
      const ok = await queue(
        db,
        { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['ads_connected'] },
        `once:email_ads_connected:${integrationId}:${what}:${userId}:${bucket}`,
        { userId, accountId },
      )
      if (ok) queued += 1
    }
    return queued
  } catch (e) {
    console.error('[ads connected email]', e instanceof Error ? e.message : e)
    return 0
  }
}

/** "A promise your customer made is due" to the person who owns the chat. Once per promise. */
export async function queuePromiseDueEmail(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  info: { promiseId: string; contact: string; what: string; dueAt: string; timezone: string; chatPath: string },
): Promise<boolean> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return false
  const who = await person(db, userId)
  if (!who) return false
  let when = info.dueAt
  try {
    when = new Intl.DateTimeFormat(who.locale ?? 'en', { dateStyle: 'medium', timeStyle: 'short', timeZone: info.timezone }).format(new Date(info.dueAt))
  } catch {
    /* keep the ISO text */
  }
  const rendered = await renderEmail('promise_due', who.locale, { name: who.name, contact: info.contact, what: info.what, when, chatPath: info.chatPath })
  return queue(
    db,
    { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['promise_due'] },
    `once:email_promise_due:${info.promiseId}`,
    { userId, accountId },
  )
}

/** "A customer needs a person" to someone who should pick the chat up. Once per person and handoff. */
export async function queueAiHandoffEmail(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  info: { conversationId: string; handoffKey: string; contact: string; reason: string; question: string },
): Promise<boolean> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return false
  const who = await person(db, userId)
  if (!who) return false
  const rendered = await renderEmail('ai_handoff', who.locale, {
    name: who.name, contact: info.contact, reason: info.reason, question: info.question, chatPath: `/inbox?c=${info.conversationId}`,
  })
  return queue(
    db,
    { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['ai_handoff'] },
    `once:email_ai_handoff:${info.conversationId}:${info.handoffKey}:${userId}`,
    { userId, accountId },
  )
}

/** A chat message nobody saw: sent at once, then as reminders. One email per person, chat and step. */
export async function queueChatUnseenEmail(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  info: { conversationId: string; step: number; contact: string; preview: string; count: number },
): Promise<boolean> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return false
  const who = await person(db, userId)
  if (!who) return false
  const rendered = await renderEmail('chat_unseen', who.locale, {
    name: who.name, contact: info.contact, preview: info.preview, count: info.count, chatPath: `/inbox?c=${info.conversationId}`,
  })
  return queue(
    db,
    { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['chat_unseen'] },
    `once:email_chat_unseen:${info.conversationId}:${info.step}:${userId}`,
    { userId, accountId },
  )
}

/** The 6-digit code that lets someone without a password confirm it is them. Never repeated: each code has its own key. */
export async function queueConfirmCodeEmail(db: SupabaseClient, userId: string, email: string, code: string, minutes: number): Promise<boolean> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return false
  const who = await person(db, userId)
  const rendered = await renderEmail('confirm_code', who?.locale, { name: who?.name ?? '', code, minutes })
  return queue(
    db,
    { to: { email, name: who?.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['confirm_code'] },
    `once:confirm_code:${userId}:${crypto.randomUUID()}`,
    { userId },
  )
}

/** "Confirm forwarding", to the address that would get the copies (not a member, so it names the person who asked). */
export async function queueEmailForwardConfirmEmail(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  info: { to: string; address: string; url: string; tokenKey: string },
): Promise<boolean> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return false
  const who = await person(db, userId)
  const rendered = await renderEmail('email_forward_confirm', who?.locale, { name: '', address: info.address, url: info.url })
  return queue(
    db,
    { to: { email: info.to }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['email_forward_confirm'] },
    `once:email_forward_confirm:${info.tokenKey}`,
    { userId, accountId },
  )
}

/** "Your mailbox is connected", to the workspace owner and admins. */
export async function queueEmailMailboxReadyEmails(db: SupabaseClient, accountId: string, address: string): Promise<number> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return 0
  const { data } = await db.from('account_members').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin'])
  let queued = 0
  for (const m of (data ?? []) as { user_id: string }[]) {
    const who = await person(db, m.user_id)
    if (!who) continue
    const rendered = await renderEmail('email_mailbox_ready', who.locale, { name: who.name, address })
    const ok = await queue(
      db,
      { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['email_mailbox_ready'] },
      `once:email_mailbox_ready:${accountId}:${address}:${m.user_id}`,
      { userId: m.user_id, accountId },
    )
    if (ok) queued += 1
  }
  return queued
}

/** "Your email domain is connected", to the workspace owner and admins. */
export async function queueEmailDomainReadyEmails(db: SupabaseClient, accountId: string, domain: string): Promise<number> {
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return 0
  const { data } = await db.from('account_members').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin'])
  let queued = 0
  for (const m of (data ?? []) as { user_id: string }[]) {
    const who = await person(db, m.user_id)
    if (!who) continue
    const rendered = await renderEmail('email_domain_ready', who.locale, { name: who.name, domain })
    const ok = await queue(
      db,
      { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['email_domain_ready'] },
      `once:email_domain_ready:${accountId}:${domain}:${m.user_id}`,
      { userId: m.user_id, accountId },
    )
    if (ok) queued += 1
  }
  return queued
}
