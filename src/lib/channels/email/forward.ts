import type { SupabaseClient } from '@supabase/supabase-js'

import { AccountSuspendedError, assertAccountNotSuspended } from '@/lib/auth/suspension'
import { getEntitlements } from '@/lib/billing/entitlements'
import { queueEmailForwardConfirmEmail } from '@/lib/email/queue'
import { enqueueOutbound, reserveOutbound, sendQueuedEmail, settleOutbound, updateOutbound, type EmailPayload, type OutboundRow } from '@/lib/outbound/queue'
import { metaValue } from '@/lib/platform-config'
import { SITE_URL } from '@/lib/seo'

import { EmailDomainError } from './domains'
import type { InboundEmail } from './inbound'
import { platformPostShiba, type PostShibaClient } from './postshiba'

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

/** At most this many forward addresses on one mailbox. */
export const MAX_FORWARDS = 5

/**
 * Adds forward addresses and emails each a confirmation link. Copies start only after an address's own link is
 * opened. Adding one that is already there (not yet confirmed) sends its link again.
 */
export async function addForwards(db: SupabaseClient, accountId: string, userId: string, id: string, input: unknown): Promise<void> {
  const list = (Array.isArray(input) ? input : [input]).map(cleanForwardAddress)
  if (list.length === 0 || list.length > MAX_FORWARDS) throw new EmailDomainError('invalid', 400)
  const { data } = await db.from('email_mailboxes').select('id, address').eq('account_id', accountId).eq('id', id).not('postshiba_inbox_id', 'is', null).maybeSingle()
  const mailbox = data as { id: string; address: string } | null
  if (!mailbox) throw new EmailDomainError('not_found', 404)
  const { data: domains } = await db.from('email_sending_domains').select('domain').eq('account_id', accountId)
  const own = ((domains ?? []) as { domain: string }[]).map((d) => d.domain.toLowerCase())
  if (list.some((to) => isOwnAddress(to, own, mailbox.address))) throw new EmailDomainError('invalid', 400)

  const { data: existing } = await db.from('email_mailbox_forwards').select('address, confirmed_at').eq('mailbox_id', id)
  const have = new Map(((existing ?? []) as { address: string; confirmed_at: string | null }[]).map((r) => [r.address, r.confirmed_at]))
  const fresh = [...new Set(list)].filter((a) => !have.has(a))
  if (have.size + fresh.length > MAX_FORWARDS) throw new EmailDomainError('limit', 409)
  // Already confirmed: nothing to do for it.
  const todo = [...new Set(list)].filter((a) => !have.get(a))

  for (const to of todo) {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
    const hash = await sha256(token)
    const { error } = await db
      .from('email_mailbox_forwards')
      .upsert({ account_id: accountId, mailbox_id: id, address: to, confirmed_at: null, token_hash: hash, token_expires_at: new Date(Date.now() + TOKEN_HOURS * 3_600_000).toISOString() }, { onConflict: 'mailbox_id,address' })
    if (error) throw new Error(`Could not save the forward address: ${error.message}`)
    const sent = await queueEmailForwardConfirmEmail(db, accountId, userId, { to, address: mailbox.address, url: `${SITE_URL}/api/channels/email/forward/confirm?token=${token}`, tokenKey: hash.slice(0, 24) })
    if (!sent) throw new EmailDomainError('provider', 502)
  }
}

export async function removeForward(db: SupabaseClient, accountId: string, id: string, address: unknown): Promise<void> {
  const { error } = await db.from('email_mailbox_forwards').delete().eq('account_id', accountId).eq('mailbox_id', id).eq('address', cleanForwardAddress(address))
  if (error) throw new Error(`Could not remove the forward address: ${error.message}`)
}

/** Whether a link is still good (opening the page must not use it up: mail scanners open links). */
export async function forwardTokenIsLive(db: SupabaseClient, token: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(token)) return false
  const { data } = await db.from('email_mailbox_forwards').select('id').eq('token_hash', await sha256(token)).gt('token_expires_at', new Date().toISOString()).maybeSingle()
  return Boolean(data)
}

/** Uses the link up and turns forwarding on for that address. False for a wrong, used or expired link. */
export async function confirmForward(db: SupabaseClient, token: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(token)) return false
  const { data } = await db
    .from('email_mailbox_forwards')
    .update({ confirmed_at: new Date().toISOString(), token_hash: null, token_expires_at: null })
    .eq('token_hash', await sha256(token))
    .gt('token_expires_at', new Date().toISOString())
    .select('id')
  return (data ?? []).length > 0
}

type Box = { address: string; local_part: string; host: string; domain: { domain: string; sending_allowed: boolean } | null }

/**
 * Sends a copy of one received email to every confirmed forward address. The mail is already stored,
 * so a problem here is reported to the caller to log, never to PostShiba as a failed webhook.
 */
export async function forwardInbound(db: SupabaseClient, mailbox: { id: string; accountId: string }, email: InboundEmail): Promise<number> {
  if (email.automated) return 0
  const { data: targets } = await db.from('email_mailbox_forwards').select('address').eq('mailbox_id', mailbox.id).eq('account_id', mailbox.accountId).not('confirmed_at', 'is', null)
  const addresses = ((targets ?? []) as { address: string }[]).map((t) => t.address)
  if (addresses.length === 0) return 0
  const { data } = await db
    .from('email_mailboxes')
    .select('address, local_part, host, domain:email_sending_domains(domain, sending_allowed)')
    .eq('id', mailbox.id)
    .eq('account_id', mailbox.accountId)
    .maybeSingle()
  const box = data as unknown as Box | null
  if (!box?.domain?.sending_allowed) return 0
  try {
    await assertAccountNotSuspended(db, mailbox.accountId)
  } catch (err) {
    if (err instanceof AccountSuspendedError) return 0
    throw err
  }

  const [client, { data: tenantRow }] = await Promise.all([platformPostShiba(db), db.from('email_tenants').select('postshiba_tenant_id').eq('account_id', mailbox.accountId).maybeSingle()])
  const tenant = (tenantRow as { postshiba_tenant_id?: string } | null)?.postshiba_tenant_id
  if (!client || !tenant) return 0
  const clusterId = (await metaValue('POSTSHIBA_CLUSTER_ID', db)) || null
  const { limits } = await getEntitlements(db, mailbox.accountId)
  const cap = (k: 'emails_per_day' | 'emails_per_month') => (typeof limits[k] === 'number' ? (limits[k] as number) : null)

  let done = 0
  for (const to of addresses) {
    try {
      if (await forwardOne(db, { client, tenant, clusterId, cap, box, mailboxId: mailbox.id, accountId: mailbox.accountId, to, email })) done += 1
    } catch (err) {
      console.error('[email] one forward failed:', err instanceof Error ? err.message : err)
    }
  }
  return done
}

interface OneForward {
  client: PostShibaClient
  tenant: string
  clusterId: string | null
  cap: (k: 'emails_per_day' | 'emails_per_month') => number | null
  box: Box
  mailboxId: string
  accountId: string
  to: string
  email: InboundEmail
}

async function forwardOne(db: SupabaseClient, o: OneForward): Promise<boolean> {
  const { box, email, to } = o
  // One slot per received email and address: a repeat of the webhook finds it taken and sends nothing.
  const reserved = await reserveOutbound(db, { accountId: o.accountId, channel: 'email', conversationId: null, key: `forward:${o.mailboxId}:${email.id}:${(await sha256(to)).slice(0, 12)}` })
  if ('existing' in reserved) return false
  const outboundId = reserved.id

  const { data: claim, error: claimError } = await db.rpc('claim_email_send', { p_account: o.accountId, p_daily: o.cap('emails_per_day'), p_monthly: o.cap('emails_per_month') })
  if (claimError || (claim !== 'ok' && claim !== 'credit')) {
    // Out of emails (or the check failed): the mail is in the Inbox, only the copy is skipped.
    await updateOutbound(db, outboundId, { status: 'failed', last_error: claimError ? claimError.message : `Not forwarded: ${claim} limit reached`, payload: {} })
    return false
  }

  const sender = (email.fromName ? `${email.fromName} <${email.fromEmail}>` : email.fromEmail).replace(/[\r\n]+/g, ' ')
  const files = [...email.attachments.map((a) => a.name), ...email.skipped]
  const text = [`From: ${sender}`, '', email.text || email.subject, files.length ? `\nAttachments (open the original in OgaDesk): ${files.join(', ')}` : ''].join('\n').trim()
  const display = (email.fromName || email.fromEmail).replace(/[\p{Cc}<>"]/gu, '').trim()
  // A mailbox on a subdomain cannot send as itself: send from the connected domain.
  const fromAddress = box.host === box.domain!.domain ? box.address : `${box.local_part}@${box.domain!.domain}`
  const payload: EmailPayload = {
    body: JSON.stringify({
      from: `"${display}" <${fromAddress}>`,
      to: [to],
      subject: email.subject || '(no subject)',
      text,
      reply_to: email.fromEmail,
      headers: { 'Message-ID': `<${crypto.randomUUID()}@${box.domain!.domain}>`, 'Auto-Submitted': 'auto-forwarded', [FORWARD_HEADER]: '1' },
      tenant: o.tenant,
    }),
    clusterId: o.clusterId,
    safeRetry: Boolean(o.clusterId),
    claim: claim as string,
  }
  await updateOutbound(db, outboundId, { payload })
  const entry: OutboundRow = {
    id: outboundId, account_id: o.accountId, channel: 'email', conversation_id: null, message_id: null,
    payload: { ...payload }, status: 'sending', attempts: 1, throttled: 0, expires_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
  }
  const outcome = await sendQueuedEmail(o.client, outboundId, payload)
  const state = await settleOutbound(db, entry, outcome)
  if (state === 'queued' && outcome.state === 'queued') await enqueueOutbound(outboundId, outcome.waitMs)
  return state === 'sent' || state === 'queued'
}
