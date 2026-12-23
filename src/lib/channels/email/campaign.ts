import type { SupabaseClient } from '@supabase/supabase-js'

import { resolveAudienceContacts, type AudienceConfig } from '@/lib/broadcast-audience'
import { getEntitlements } from '@/lib/billing/entitlements'
import { buildEmail, recipientVariables } from '@/lib/campaigns/content'
import { recipientToken } from '@/lib/campaigns/tracking'
import { skipReason, unsubscribeToken } from '@/lib/campaigns/unsubscribe'
import { enqueueOutbound, type OutboundRow, type Outcome } from '@/lib/outbound/queue'
import { SITE_URL } from '@/lib/seo'

import { PostShibaError, type BulkResult, type PostShibaClient } from './postshiba'

// Bulk email campaigns. A campaign is cut into chunks of up to 1,000 recipients; each chunk is one row
// on the outbound queue (key camp:<campaign>:<n>), sent as one PostShiba bulk request. Nothing here
// reads or writes the customer's inbox.

export const CHUNK_SIZE = 1000
/** Chunks go out this far apart, so a late unsubscribe still stops most of a big campaign. */
export const CHUNK_SPACING_MS = 30_000
const INSERT_BATCH = 500

export class CampaignError extends Error {
  constructor(readonly code: 'invalid' | 'not_found' | 'no_mailbox' | 'no_recipients' | 'not_draft', message: string) {
    super(message)
    this.name = 'CampaignError'
  }
}

export interface CampaignInput {
  name: string
  subject: string
  body: string
  audience: AudienceConfig
  permissionConfirmed: boolean
  mailboxId?: string | null
}

const chunkKey = (campaignId: string, n: number) => `camp:${campaignId}:${n}`

/** Saves a draft. The message is checked and its links are fixed here, so what is tracked is what was approved. */
export async function createCampaign(db: SupabaseClient, accountId: string, userId: string | null, input: CampaignInput): Promise<{ id: string }> {
  const name = input.name?.trim().slice(0, 200)
  const subject = input.subject?.trim()
  const body = input.body?.trim()
  if (!name || !subject || !body) throw new CampaignError('invalid', 'A name, a subject and a message are needed.')
  if (body.length > 20_000 || subject.length > 200) throw new CampaignError('invalid', 'The message is too long.')
  if (input.permissionConfirmed !== true) throw new CampaignError('invalid', 'Confirm that these people agreed to hear from you.')
  const { links } = buildEmail({ subject, body, businessName: '', siteUrl: SITE_URL })
  if (input.mailboxId) {
    const { data } = await db.from('email_mailboxes').select('id').eq('id', input.mailboxId).eq('account_id', accountId).maybeSingle()
    if (!data) throw new CampaignError('no_mailbox', 'That mailbox is not yours.')
  }
  const { data, error } = await db.from('campaigns').insert({
    account_id: accountId, created_by: userId, channel: 'email', name, subject, body, links,
    audience_filter: input.audience as unknown as Record<string, unknown>,
    permission_confirmed: true, mailbox_id: input.mailboxId ?? null,
  }).select('id').single()
  if (error || !data) throw new Error(`Could not save the campaign: ${error?.message ?? 'unknown'}`)
  return { id: (data as { id: string }).id }
}

/** Turns a draft into recipients and queued chunks. Safe to call twice: only the first call finds a draft. */
export async function startCampaign(db: SupabaseClient, accountId: string, campaignId: string): Promise<{ recipients: number; skipped: number; chunks: number }> {
  const { data: claimed } = await db.from('campaigns').update({ status: 'sending', started_at: new Date().toISOString() })
    .eq('id', campaignId).eq('account_id', accountId).eq('status', 'draft').select('audience_filter').maybeSingle()
  if (!claimed) {
    const { data: any } = await db.from('campaigns').select('id').eq('id', campaignId).eq('account_id', accountId).maybeSingle()
    throw any ? new CampaignError('not_draft', 'This campaign was already started.') : new CampaignError('not_found', 'Campaign not found.')
  }
  try {
    const contacts = await resolveAudienceContacts(db, (claimed as { audience_filter: AudienceConfig }).audience_filter, async () => [], { accountId })
    let slot = 0
    const rows = contacts.map((c) => {
      const reason = skipReason(c as unknown as Parameters<typeof skipReason>[0], 'email')
      return { campaign_id: campaignId, account_id: accountId, contact_id: c.id, status: reason ? 'skipped' : 'pending', skip_reason: reason, chunk: reason ? null : Math.floor(slot++ / CHUNK_SIZE) }
    })
    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      const { error } = await db.from('campaign_recipients').upsert(rows.slice(i, i + INSERT_BATCH), { onConflict: 'campaign_id,contact_id', ignoreDuplicates: true })
      if (error) throw new Error(error.message)
    }
    const pending = rows.filter((r) => r.status === 'pending')
    if (pending.length === 0) throw new CampaignError('no_recipients', 'Nobody in this audience can be emailed.')

    const total = Math.ceil(pending.length / CHUNK_SIZE)
    let chunks = 0
    for (let i = 0; i < total; i++) {
      const wait = chunks * CHUNK_SPACING_MS
      const { data: row, error } = await db.from('outbound_messages').insert({
        account_id: accountId, channel: 'email', conversation_id: null, idempotency_key: chunkKey(campaignId, chunks), source: 'campaign',
        status: 'queued', payload: { campaignId, safeRetry: true }, next_attempt_at: new Date(Date.now() + wait).toISOString(),
      }).select('id').single()
      chunks += 1
      if (error?.code === '23505') continue
      if (error || !row) throw new Error(error?.message ?? 'could not queue')
      await enqueueOutbound((row as { id: string }).id, wait)
    }
    await db.from('campaigns').update({ total_recipients: pending.length, updated_at: new Date().toISOString() }).eq('id', campaignId)
    return { recipients: pending.length, skipped: rows.length - pending.length, chunks }
  } catch (err) {
    // Nothing was handed to anyone yet: put it back as a draft so it can be fixed and started again.
    await db.from('outbound_messages').delete().eq('account_id', accountId).like('idempotency_key', `camp:${campaignId}:%`).eq('status', 'queued')
    await db.from('campaigns').update({ status: 'draft', started_at: null }).eq('id', campaignId)
    throw err
  }
}

interface RecipientRow { id: string; contact_id: string; claim: string | null; contact: { name: string | null; email: string | null; phone: string | null; blocked_at: string | null; email_unsubscribed_at: string | null; sms_unsubscribed_at: string | null } | null }

async function fromAddress(db: SupabaseClient, accountId: string, mailboxId: string | null) {
  let query = db.from('email_mailboxes').select('local_part, host, address, sender_name, domain:email_sending_domains!inner(domain, sending_allowed)').eq('account_id', accountId).eq('domain.sending_allowed', true)
  if (mailboxId) query = query.eq('id', mailboxId)
  const { data } = await query.order('created_at').limit(1)
  const box = (data as unknown as { local_part: string; host: string; address: string; sender_name: string | null; domain: { domain: string } }[] | null)?.[0]
  if (!box) return null
  // A mailbox on a subdomain cannot send as itself: send from the connected domain and point replies back.
  const from = box.host === box.domain.domain ? box.address : `${box.local_part}@${box.domain.domain}`
  return { from, replyTo: from === box.address ? undefined : box.address, name: box.sender_name }
}

const unanswered = (err: unknown) => !(err instanceof PostShibaError) || err.status === 0 || err.status >= 500

/** Sends one chunk. Returns what the queue should do with its row. */
export async function deliverCampaignChunk(db: SupabaseClient, client: PostShibaClient, row: OutboundRow & { idempotency_key?: string }): Promise<Outcome> {
  const campaignId = (row.payload as { campaignId?: string }).campaignId
  const key = row.idempotency_key ?? ''
  const { data: camp } = campaignId ? await db.from('campaigns').select('id, account_id, status, subject, body, mailbox_id, links').eq('id', campaignId).eq('account_id', row.account_id).maybeSingle() : { data: null }
  const campaign = camp as { id: string; status: string; subject: string; body: string; mailbox_id: string | null } | null
  if (!campaign || campaign.status === 'cancelled') return { state: 'sent', providerId: null }
  const reference = key || chunkKey(campaign.id, 0)

  // The recipients of this chunk were fixed when the campaign started: chunk n is always the same people.
  const n = Number(reference.split(':')[2] ?? 0)
  const { data: rows } = await db.from('campaign_recipients')
    .select('id, contact_id, claim, contact:contacts(name, email, phone, blocked_at, email_unsubscribed_at, sms_unsubscribed_at)')
    .eq('campaign_id', campaign.id).eq('chunk', n).eq('status', 'pending').order('id').limit(CHUNK_SIZE)
  let recipients = (rows ?? []) as unknown as RecipientRow[]
  if (recipients.length === 0) return finish(db, campaign.id, { state: 'sent', providerId: null })

  // A repeat after an unanswered request: ask first whether the first one was accepted.
  if (row.attempts > 1) {
    let found: BulkResult | null
    try {
      found = await client.findBulk(reference)
    } catch (err) {
      return { state: 'queued', waitMs: 120_000, throttled: false, error: err instanceof Error ? err.message : 'lookup failed' }
    }
    if (found) return finish(db, campaign.id, await settleAccepted(db, row.account_id, campaign.id, recipients, found))
  }

  // Leave out anyone who opted out, was blocked or lost their address since the campaign was started.
  const stale = recipients.filter((r) => !r.contact || skipReason(r.contact, 'email'))
  if (stale.length) {
    await db.from('campaign_recipients').upsert(stale.map((r) => ({ id: r.id, campaign_id: campaign.id, account_id: row.account_id, contact_id: r.contact_id, status: 'skipped', skip_reason: r.contact ? skipReason(r.contact, 'email') : 'no_address' })), { onConflict: 'id' })
    const gone = new Set(stale.map((r) => r.id))
    recipients = recipients.filter((r) => !gone.has(r.id))
  }
  if (recipients.length === 0) return finish(db, campaign.id, { state: 'sent', providerId: null })

  const sender = await fromAddress(db, row.account_id, campaign.mailbox_id)
  const { data: tenantRow } = await db.from('email_tenants').select('postshiba_tenant_id').eq('account_id', row.account_id).maybeSingle()
  const tenant = (tenantRow as { postshiba_tenant_id?: string } | null)?.postshiba_tenant_id
  if (!sender || !tenant) return fail(db, row, campaign.id, recipients, 'Your email domain is not connected.')

  // Allowance: only recipients without a claim yet need one (a retry keeps what it already took).
  const unclaimed = recipients.filter((r) => !r.claim)
  if (unclaimed.length) {
    const { limits } = await getEntitlements(db, row.account_id)
    const cap = (k: 'emails_per_day' | 'emails_per_month') => (typeof limits[k] === 'number' ? (limits[k] as number) : null)
    const { data: got, error } = await db.rpc('claim_email_sends', { p_account: row.account_id, p_daily: cap('emails_per_day'), p_monthly: cap('emails_per_month'), p_n: unclaimed.length })
    if (error) return { state: 'queued', waitMs: 120_000, throttled: false, error: error.message }
    const g = got as { plan: number; credit: number; short: number }
    const updates = unclaimed.map((r, i) => {
      const claim = i < g.plan ? 'ok' : i < g.plan + g.credit ? 'credit' : null
      r.claim = claim
      return claim
        ? { id: r.id, campaign_id: campaign.id, account_id: row.account_id, contact_id: r.contact_id, status: 'pending', claim }
        : { id: r.id, campaign_id: campaign.id, account_id: row.account_id, contact_id: r.contact_id, status: 'skipped', skip_reason: 'no_credits' }
    })
    await db.from('campaign_recipients').upsert(updates, { onConflict: 'id' })
    recipients = recipients.filter((r) => r.claim)
    if (recipients.length === 0) return finish(db, campaign.id, { state: 'sent', providerId: null })
  }

  const { data: account } = await db.from('accounts').select('name').eq('id', row.account_id).maybeSingle()
  const businessName = (account as { name?: string } | null)?.name ?? ''
  const built = buildEmail({ subject: campaign.subject, body: campaign.body, businessName, siteUrl: SITE_URL })
  const name = (sender.name || businessName).replace(/[\p{Cc}<>"]/gu, '').trim()
  const bulk = {
    from: name ? `"${name}" <${sender.from}>` : sender.from,
    subject: built.subject, html: built.html, text: built.text,
    ...(sender.replyTo ? { reply_to: sender.replyTo } : {}),
    headers: { 'List-Unsubscribe': '<{{ unsubscribe_url }}>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', Precedence: 'bulk' },
    tenant, reference,
    messages: recipients.map((r) => ({
      to: r.contact!.email!.trim(),
      name: r.contact!.name ?? undefined,
      variables: recipientVariables(r.contact!, { t: recipientToken(r.id), unsubscribe_url: `${SITE_URL}/api/unsubscribe/${unsubscribeToken(r.contact_id, 'email')}` }),
      unique_args: { ogadesk_campaign: campaign.id, ogadesk_recipient: r.id },
    })),
  }
  try {
    return finish(db, campaign.id, await settleAccepted(db, row.account_id, campaign.id, recipients, await client.sendBulk(bulk)))
  } catch (err) {
    if (err instanceof PostShibaError && err.status === 429) return { state: 'queued', waitMs: (err.retryAfterSec ?? 60) * 1000, throttled: true, error: err.message }
    if (err instanceof PostShibaError && err.code === 'too_many_recipients') return { state: 'queued', waitMs: 3_600_000, throttled: false, error: 'Over the sending limit for today; will try again.' }
    // Unanswered: the next attempt looks the request up by its reference before sending again.
    if (unanswered(err)) return { state: 'queued', waitMs: Math.min(2 ** Math.max(row.attempts, 1), 30) * 60_000, throttled: false, error: err instanceof Error ? err.message : 'no answer' }
    return fail(db, row, campaign.id, recipients, err instanceof Error ? err.message : 'The email service refused the campaign.')
  }
}

/** The bulk was accepted: every recipient is now "sent", with PostShiba's message id when it gave one. */
async function settleAccepted(db: SupabaseClient, accountId: string, campaignId: string, recipients: RecipientRow[], result: BulkResult): Promise<Outcome> {
  const ids = new Map((result.messages ?? []).map((m) => [m.to.toLowerCase(), m.message_id]))
  const now = new Date().toISOString()
  const rows = recipients.map((r) => ({
    id: r.id, campaign_id: campaignId, account_id: accountId, contact_id: r.contact_id, claim: r.claim, status: 'sent', sent_at: now,
    provider_id: ids.get((r.contact?.email ?? '').trim().toLowerCase()) ?? null,
  }))
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const { error } = await db.from('campaign_recipients').upsert(rows.slice(i, i + INSERT_BATCH), { onConflict: 'id' })
    if (error) throw new Error(`could not record the send: ${error.message}`)
  }
  return { state: 'sent', providerId: result.id ?? null }
}

/** The chunk can never be sent: give the allowance back and mark its recipients failed. */
async function fail(db: SupabaseClient, row: OutboundRow, campaignId: string, recipients: RecipientRow[], reason: string): Promise<Outcome> {
  const plan = recipients.filter((r) => r.claim === 'ok').length
  const credit = recipients.filter((r) => r.claim === 'credit').length
  if (plan + credit > 0) await db.rpc('release_email_sends', { p_account: row.account_id, p_plan: plan, p_credit: credit })
  await db.from('campaign_recipients').upsert(recipients.map((r) => ({ id: r.id, campaign_id: campaignId, account_id: row.account_id, contact_id: r.contact_id, status: 'failed', claim: null, error: reason.slice(0, 300) })), { onConflict: 'id' })
  return finish(db, campaignId, { state: 'failed', error: reason })
}

/** The last chunk to finish closes the campaign. */
async function finish(db: SupabaseClient, campaignId: string, outcome: Outcome): Promise<Outcome> {
  const { count } = await db.from('outbound_messages').select('id', { count: 'exact', head: true }).like('idempotency_key', `camp:${campaignId}:%`).in('status', ['queued', 'sending'])
  // This chunk's own row is still "sending" until the queue settles it, so one open row means "last".
  if ((count ?? 0) <= 1) await db.from('campaigns').update({ status: 'sent', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', campaignId).eq('status', 'sending')
  return outcome
}
