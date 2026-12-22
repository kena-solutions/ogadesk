import type { SupabaseClient } from '@supabase/supabase-js'

import { AccountSuspendedError, assertAccountNotSuspended } from '@/lib/auth/suspension'
import { getEntitlements } from '@/lib/billing/entitlements'
import { queueEmailForwardConfirmEmail } from '@/lib/email/queue'
import { enqueueOutbound, reserveOutbound, sendQueuedEmail, settleOutbound, updateOutbound, type EmailPayload, type OutboundRow } from '@/lib/outbound/queue'
import { metaValue } from '@/lib/platform-config'
import { SITE_URL } from '@/lib/seo'

import { EmailDomainError } from './domains'
import type { InboundEmail } from './inbound'
import { platformPostShiba } from './postshiba'

// ============================================================
// "Also forward a copy to": a mailbox hands each email it receives to one more address.
// The address must confirm first (a link emailed to it), the copy never loops, it goes through
// the outbound queue under one key per inbound email, and it counts as one email of the plan.
// ============================================================

const TOKEN_HOURS = 48
const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/

export const FORWARD_HEADER = 'X-OgaDesk-Forward'

const sha256 = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))).map((b) => b.toString(16).padStart(2, '0')).join('')

export function cleanForwardAddress(value: unknown): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (email.length > 200 || !ADDRESS.test(email)) throw new EmailDomainError('invalid', 400)
  return email
}

/** True when the address is on a domain the workspace sends from, or is the mailbox itself: that would loop. */
export function isOwnAddress(email: string, ownDomains: string[], mailboxAddress: string): boolean {
  if (email === mailboxAddress.toLowerCase()) return true
  const host = email.split('@')[1] ?? ''
  return ownDomains.some((d) => host === d || host.endsWith(`.${d}`))
}

/** Saves the address and emails it a confirmation link. Forwarding stays off until the link is opened. */
export async function setForward(db: SupabaseClient, accountId: string, userId: string, id: string, input: unknown): Promise<void> {
  const to = cleanForwardAddress(input)
  const { data } = await db.from('email_mailboxes').select('id, address').eq('account_id', accountId).eq('id', id).not('postshiba_inbox_id', 'is', null).maybeSingle()
  const mailbox = data as { id: string; address: string } | null
  if (!mailbox) throw new EmailDomainError('not_found', 404)
  const { data: domains } = await db.from('email_sending_domains').select('domain').eq('account_id', accountId)
  if (isOwnAddress(to, ((domains ?? []) as { domain: string }[]).map((d) => d.domain.toLowerCase()), mailbox.address)) throw new EmailDomainError('invalid', 400)

  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
  const hash = await sha256(token)
  const { error } = await db
    .from('email_mailboxes')
    .update({ forward_to: to, forward_confirmed_at: null, forward_token_hash: hash, forward_token_expires_at: new Date(Date.now() + TOKEN_HOURS * 3_600_000).toISOString() })
    .eq('id', id)
    .eq('account_id', accountId)
  if (error) throw new Error(`Could not save the forward address: ${error.message}`)
  const sent = await queueEmailForwardConfirmEmail(db, accountId, userId, { to, address: mailbox.address, url: `${SITE_URL}/api/channels/email/forward/confirm?token=${token}`, tokenKey: hash.slice(0, 24) })
  if (!sent) throw new EmailDomainError('provider', 502)
}

export async function removeForward(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  const { error } = await db
    .from('email_mailboxes')
    .update({ forward_to: null, forward_confirmed_at: null, forward_token_hash: null, forward_token_expires_at: null })
    .eq('id', id)
    .eq('account_id', accountId)
  if (error) throw new Error(`Could not remove the forward address: ${error.message}`)
}

/** Whether a link is still good (opening the page must not use it up: mail scanners open links). */
export async function forwardTokenIsLive(db: SupabaseClient, token: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(token)) return false
  const { data } = await db.from('email_mailboxes').select('id').eq('forward_token_hash', await sha256(token)).gt('forward_token_expires_at', new Date().toISOString()).maybeSingle()
  return Boolean(data)
}

/** Uses the link up and turns forwarding on. False for a wrong, used or expired link. */
export async function confirmForward(db: SupabaseClient, token: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(token)) return false
  const { data } = await db
    .from('email_mailboxes')
    .update({ forward_confirmed_at: new Date().toISOString(), forward_token_hash: null, forward_token_expires_at: null })
    .eq('forward_token_hash', await sha256(token))
    .gt('forward_token_expires_at', new Date().toISOString())
    .select('id')
  return (data ?? []).length > 0
}

type Box = { address: string; local_part: string; host: string; forward_to: string | null; forward_confirmed_at: string | null; domain: { domain: string; sending_allowed: boolean } | null }

/**
 * Sends a copy of one received email to the confirmed forward address. The mail is already stored,
 * so a problem here is reported to the caller to log, never to PostShiba as a failed webhook.
 */
export async function forwardInbound(db: SupabaseClient, mailbox: { id: string; accountId: string }, email: InboundEmail): Promise<'sent' | 'queued' | 'skipped'> {
  if (email.automated) return 'skipped'
  const { data } = await db
    .from('email_mailboxes')
    .select('address, local_part, host, forward_to, forward_confirmed_at, domain:email_sending_domains(domain, sending_allowed)')
    .eq('id', mailbox.id)
    .eq('account_id', mailbox.accountId)
    .maybeSingle()
  const box = data as unknown as Box | null
  if (!box?.forward_to || !box.forward_confirmed_at || !box.domain?.sending_allowed) return 'skipped'
  try {
    await assertAccountNotSuspended(db, mailbox.accountId)
  } catch (err) {
    if (err instanceof AccountSuspendedError) return 'skipped'
    throw err
  }

  const [client, { data: tenantRow }] = await Promise.all([platformPostShiba(db), db.from('email_tenants').select('postshiba_tenant_id').eq('account_id', mailbox.accountId).maybeSingle()])
  const tenant = (tenantRow as { postshiba_tenant_id?: string } | null)?.postshiba_tenant_id
  if (!client || !tenant) return 'skipped'

  // One slot per received email: a repeat of the webhook finds it taken and sends nothing.
  const reserved = await reserveOutbound(db, { accountId: mailbox.accountId, channel: 'email', conversationId: null, key: `forward:${mailbox.id}:${email.id}` })
  if ('existing' in reserved) return 'skipped'
  const outboundId = reserved.id

  const { limits } = await getEntitlements(db, mailbox.accountId)
  const cap = (k: 'emails_per_day' | 'emails_per_month') => (typeof limits[k] === 'number' ? (limits[k] as number) : null)
  const { data: claim, error: claimError } = await db.rpc('claim_email_send', { p_account: mailbox.accountId, p_daily: cap('emails_per_day'), p_monthly: cap('emails_per_month') })
  if (claimError || (claim !== 'ok' && claim !== 'credit')) {
    // Out of emails (or the check failed): the mail is in the Inbox, only the copy is skipped.
    await updateOutbound(db, outboundId, { status: 'failed', last_error: claimError ? claimError.message : `Not forwarded: ${claim} limit reached`, payload: {} })
    return 'skipped'
  }

  const sender = (email.fromName ? `${email.fromName} <${email.fromEmail}>` : email.fromEmail).replace(/[\r\n]+/g, ' ')
  const files = [...email.attachments.map((a) => a.name), ...email.skipped]
  const text = [`From: ${sender}`, '', email.text || email.subject, files.length ? `\nAttachments (open the original in OgaDesk): ${files.join(', ')}` : ''].join('\n').trim()
  const display = (email.fromName || email.fromEmail).replace(/[\p{Cc}<>"]/gu, '').trim()
  // A mailbox on a subdomain cannot send as itself: send from the connected domain.
  const fromAddress = box.host === box.domain.domain ? box.address : `${box.local_part}@${box.domain.domain}`
  const clusterId = (await metaValue('POSTSHIBA_CLUSTER_ID', db)) || null
  const payload: EmailPayload = {
    body: JSON.stringify({
      from: `"${display}" <${fromAddress}>`,
      to: [box.forward_to],
      subject: email.subject || '(no subject)',
      text,
      reply_to: email.fromEmail,
      headers: { 'Message-ID': `<${crypto.randomUUID()}@${box.domain.domain}>`, 'Auto-Submitted': 'auto-forwarded', [FORWARD_HEADER]: '1' },
      tenant,
    }),
    clusterId,
    safeRetry: Boolean(clusterId),
    claim: claim as string,
  }
  await updateOutbound(db, outboundId, { payload })
  const entry: OutboundRow = {
    id: outboundId, account_id: mailbox.accountId, channel: 'email', conversation_id: null, message_id: null,
    payload: { ...payload }, status: 'sending', attempts: 1, throttled: 0, expires_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
  }
  const outcome = await sendQueuedEmail(client, outboundId, payload)
  const state = await settleOutbound(db, entry, outcome)
  if (state === 'queued' && outcome.state === 'queued') await enqueueOutbound(outboundId, outcome.waitMs)
  return state === 'sent' ? 'sent' : state === 'queued' ? 'queued' : 'skipped'
}
