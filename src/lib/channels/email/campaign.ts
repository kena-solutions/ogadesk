import type { SupabaseClient } from '@supabase/supabase-js'

import { resolveAudienceContacts, type AudienceConfig } from '@/lib/broadcast-audience'
import { getEntitlements } from '@/lib/billing/entitlements'
import { showsBranding } from '@/lib/branding'
import { buildEmail, buildTemplateEmail, recipientVariables, renderLiquid, type BuiltEmail } from '@/lib/campaigns/content'
import { loadSmartValues } from '@/lib/campaigns/smart-tags'
import { recipientToken } from '@/lib/campaigns/tracking'
import { skipReason, unsubscribeToken } from '@/lib/campaigns/unsubscribe'
import { loadRates, smsSkip } from '@/lib/channels/sms/rates'
import { enqueueOutbound, sendQueuedEmail, type OutboundRow, type Outcome } from '@/lib/outbound/queue'
import { metaValue } from '@/lib/platform-config'
import { SITE_URL } from '@/lib/seo'

import { applyContactValues } from '@/lib/templates/contact-values'
import { fillParams } from '@/lib/templates/params'
import { checkAddresses } from './address-check'
import { resolveFrom } from './from'
import { PostShibaError, type BulkResult, type OutboundEmail, type PostShibaClient } from './postshiba'

// Bulk email campaigns. A campaign is cut into chunks of up to 1,000 recipients; each chunk is one row
// on the outbound queue (key camp:<campaign>:<n>), sent as one PostShiba bulk request. Nothing here
// reads or writes the customer's inbox.

export const CHUNK_SIZE = 1000
/** Chunks go out this far apart, so a late unsubscribe still stops most of a big campaign. */
export const CHUNK_SPACING_MS = 30_000
/** One email per person ("single" mode) goes out in small chunks, a few seconds apart. */
export const SINGLE_CHUNK_SIZE = 50
export const SINGLE_CHUNK_SPACING_MS = 5_000
/** How many of a chunk's emails are in flight at once. */
const SINGLE_PARALLEL = 8
/** Chunk rows beyond these wait in the ledger; the sweep puts them on the queue when they are due. */
const ENQUEUE_AHEAD = 20
const INSERT_BATCH = 500

export class CampaignError extends Error {
  constructor(readonly code: 'invalid' | 'not_found' | 'no_mailbox' | 'no_sender' | 'no_recipients' | 'not_draft' | 'invalid_schedule', message: string) {
    super(message)
    this.name = 'CampaignError'
  }
}

export interface CampaignInput {
  name: string
  /** Typed in the form (plain text), or taken from the template. */
  subject?: string
  body?: string
  /** A ready email template: its design, subject and preview text are copied into the campaign. */
  templateId?: string
  audience: AudienceConfig
  /** Kept for old callers; no longer required. */
  permissionConfirmed?: boolean
  mailboxId?: string | null
  /** A sender from the Senders tab; wins over the mailbox. */
  emailSenderId?: string | null
  /** Leave out addresses that look undeliverable, checked when the campaign starts. */
  skipBadAddresses?: boolean
  /** Replaces the template's contact tags, for a campaign of one person (a form's welcome). */
  contactValues?: Record<string, string>
}

const chunkKey = (campaignId: string, n: number) => `camp:${campaignId}:${n}`

/** Saves a draft. The message is checked and its links are fixed here, so what is tracked is what was approved. */
export async function createCampaign(db: SupabaseClient, accountId: string, userId: string | null, input: CampaignInput): Promise<{ id: string }> {
  const name = input.name?.trim().slice(0, 200)
  if (!name) throw new CampaignError('invalid', 'A name is needed.')

  let subject = input.subject?.trim() ?? ''
  let body = input.body?.trim() ?? ''
  let html: string | null = null
  let previewText: string | null = null
  let senderName: string | null = null
  let mailboxId = input.mailboxId ?? null
  let senderId = input.emailSenderId ?? null
  if (senderId) {
    const { data: own } = await db.from('email_senders').select('id').eq('id', senderId).eq('account_id', accountId).maybeSingle()
    if (!own) throw new CampaignError('invalid', 'That sender was not found.')
  }
  if (input.templateId) {
    // A copy: editing the template afterwards never changes this campaign.
    const { data: tpl } = await db.from('email_templates').select('id, subject, body, html, preview_text, sender_name, mailbox_id, email_sender_id, status, category').eq('id', input.templateId).eq('account_id', accountId).maybeSingle()
    const t = tpl as { id: string; subject: string; body: string; html: string; preview_text: string; sender_name: string | null; mailbox_id: string | null; email_sender_id: string | null; status: string; category?: string } | null
    if (!t) throw new CampaignError('not_found', 'That template was not found.')
    if (t.status !== 'ready') throw new CampaignError('invalid', 'Only a template that is ready can be sent.')
    if (t.category === 'transactional') throw new CampaignError('invalid', 'Transactional templates are sent through the API, not in a broadcast.')
    // A {{param.x}} tag has no value in a broadcast: it becomes its fallback, or nothing, never raw text.
    const put = (text: string, asHtml?: boolean) => applyContactValues(fillParams(text, {}, { html: asHtml }), input.contactValues ?? {}, { html: asHtml })
    subject = put(t.subject).trim()
    body = put(t.body).trim()
    html = put(t.html, true)
    previewText = put(t.preview_text ?? '') || null
    senderName = t.sender_name
    mailboxId = mailboxId ?? t.mailbox_id
    // A mailbox chosen for this send must not be overridden by the template's sender.
    senderId = senderId ?? (input.mailboxId ? null : t.email_sender_id)
  }
  if (!subject || !body) throw new CampaignError('invalid', 'A subject and a message are needed.')
  if (body.length > 20_000 || subject.length > 200) throw new CampaignError('invalid', 'The message is too long.')
  const links = html
    ? buildTemplateEmail({ subject, html, text: body, previewText: previewText ?? '', businessName: '', siteUrl: SITE_URL }).links
    : buildEmail({ subject, body, businessName: '', siteUrl: SITE_URL }).links
  // Needs an address it can really send from: the chosen mailbox, or any connected one.
  if (!(await resolveFrom(db, accountId, { senderId, mailboxId }))) throw new CampaignError('no_mailbox', 'Connect your email domain and a mailbox first.')
  const { data, error } = await db.from('campaigns').insert({
    account_id: accountId, created_by: userId, channel: 'email', name, subject, body, links,
    html, preview_text: previewText, sender_name: senderName, template_id: input.templateId ?? null,
    audience_filter: { ...(input.audience as unknown as Record<string, unknown>), ...(input.skipBadAddresses ? { skipBadEmails: true } : {}) },
    permission_confirmed: true, mailbox_id: mailboxId, email_sender_id: senderId,
  }).select('id').single()
  if (error || !data) throw new Error(`Could not save the campaign: ${error?.message ?? 'unknown'}`)
  return { id: (data as { id: string }).id }
}

/** Turns a draft into recipients and queued chunks. Safe to call twice: only the first call finds a draft. */
export async function startCampaign(db: SupabaseClient, accountId: string, campaignId: string, opts: { contactIds?: string[] } = {}): Promise<{ recipients: number; skipped: number; chunks: number }> {
  // Fixed for the campaign's whole life: its chunks are cut for this mode.
  const mode: 'single' | 'bulk' = (await metaValue('EMAIL_CAMPAIGN_MODE', db).catch(() => undefined)) === 'bulk' ? 'bulk' : 'single'
  const { data: claimed } = await db.from('campaigns').update({ status: 'sending', started_at: new Date().toISOString(), send_mode: mode })
    .eq('id', campaignId).eq('account_id', accountId).eq('status', 'draft').select('audience_filter, channel').maybeSingle()
  if (!claimed) {
    const { data: any } = await db.from('campaigns').select('id').eq('id', campaignId).eq('account_id', accountId).maybeSingle()
    throw any ? new CampaignError('not_draft', 'This campaign was already started.') : new CampaignError('not_found', 'Campaign not found.')
  }
  const channel = (claimed as { channel?: 'email' | 'sms' }).channel ?? 'email'
  if (channel === 'sms') await Promise.resolve(db.rpc('sms_monthly_topup', { p_account: accountId })).catch(() => null) // this month's free credits, if the plan has them
  // Texts are always sent one person at a time; so are emails unless the admin chose bulk.
  const size = channel === 'email' && mode === 'bulk' ? CHUNK_SIZE : SINGLE_CHUNK_SIZE
  const spacing = channel === 'email' && mode === 'bulk' ? CHUNK_SPACING_MS : SINGLE_CHUNK_SPACING_MS
  try {
    // `contactIds` is for this run only (a form's welcome message goes to one lead); stored audiences never keep ids.
    const audience = opts.contactIds ? ({ type: 'contacts', contactIds: opts.contactIds } as AudienceConfig) : (claimed as { audience_filter: AudienceConfig }).audience_filter
    const contacts = await resolveAudienceContacts(db, audience, async () => [], { accountId })
    const rates = channel === 'sms' ? await loadRates(db) : []
    const check = channel === 'email' && (claimed as { audience_filter: { skipBadEmails?: boolean } }).audience_filter.skipBadEmails === true
    const bad = check ? await checkAddresses(contacts.filter((c) => !skipReason(c, 'email')).map((c) => c.email!.trim())) : null
    let slot = 0
    const rows = contacts.map((c) => {
      const reason: string | null = skipReason(c as unknown as Parameters<typeof skipReason>[0], channel) ?? (channel === 'sms' ? smsSkip((c as { phone?: string | null }).phone, rates) : bad?.has(c.email!.trim()) ? 'bad_address' : null)
      return { campaign_id: campaignId, account_id: accountId, contact_id: c.id, status: reason ? 'skipped' : 'pending', skip_reason: reason, chunk: reason ? null : Math.floor(slot++ / size) }
    })
    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      const { error } = await db.from('campaign_recipients').upsert(rows.slice(i, i + INSERT_BATCH), { onConflict: 'campaign_id,contact_id', ignoreDuplicates: true })
      if (error) throw new Error(error.message)
    }
    const pending = rows.filter((r) => r.status === 'pending')
    if (pending.length === 0) throw new CampaignError('no_recipients', channel === 'sms' ? 'Nobody in this audience can be texted.' : 'Nobody in this audience can be emailed.')

    const total = Math.ceil(pending.length / size)
    const now = Date.now()
    const chunkRows = Array.from({ length: total }, (_, n) => ({
      account_id: accountId, channel, conversation_id: null, idempotency_key: chunkKey(campaignId, n), source: 'campaign',
      status: 'queued', payload: { campaignId, safeRetry: true }, next_attempt_at: new Date(now + n * spacing).toISOString(),
    }))
    // One request for every chunk row; only the first few go on the queue now, the rest are put there by the sweep when due.
    const { data: inserted, error } = await db.from('outbound_messages').upsert(chunkRows, { onConflict: 'account_id,idempotency_key', ignoreDuplicates: true }).select('id, idempotency_key')
    if (error) throw new Error(error.message)
    const ids = new Map(((inserted ?? []) as { id: string; idempotency_key: string }[]).map((r) => [r.idempotency_key, r.id]))
    let chunks = 0
    for (let n = 0; n < total; n++) {
      chunks += 1
      const id = ids.get(chunkKey(campaignId, n))
      if (id && n < ENQUEUE_AHEAD) await enqueueOutbound(id, n * spacing)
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

/**
 * Stops a campaign that is still sending. Anyone not yet handled is skipped ("cancelled"), the allowance their
 * email had already taken is given back, and chunks still waiting are removed. A chunk being sent right now
 * finishes the people it already started on; nobody is texted or emailed after that.
 */
export async function cancelCampaign(db: SupabaseClient, accountId: string, campaignId: string): Promise<{ cancelled: number }> {
  const { data: claimed } = await db.from('campaigns').update({ status: 'cancelled', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', campaignId).eq('account_id', accountId).in('status', ['sending', 'scheduled']).select('id').maybeSingle()
  if (!claimed) {
    const { data: any } = await db.from('campaigns').select('id').eq('id', campaignId).eq('account_id', accountId).maybeSingle()
    throw any ? new CampaignError('not_draft', 'This campaign is not sending any more.') : new CampaignError('not_found', 'Campaign not found.')
  }
  await db.from('outbound_messages').delete().eq('account_id', accountId).like('idempotency_key', `camp:${campaignId}:%`).eq('status', 'queued')
  const { data: pending } = await db.from('campaign_recipients').select('id, claim').eq('campaign_id', campaignId).eq('account_id', accountId).eq('status', 'pending').limit(100_000)
  const rows = (pending ?? []) as { id: string; claim: string | null }[]
  const plan = rows.filter((r) => r.claim === 'ok').length
  const credit = rows.filter((r) => r.claim === 'credit').length
  if (plan + credit > 0) await db.rpc('release_email_sends', { p_account: accountId, p_plan: plan, p_credit: credit })
  await db.from('campaign_recipients').update({ status: 'skipped', skip_reason: 'cancelled', claim: null }).eq('campaign_id', campaignId).eq('account_id', accountId).eq('status', 'pending')
  return { cancelled: rows.length }
}

interface RecipientRow { id: string; contact_id: string; claim: string | null; contact: { name: string | null; email: string | null; phone: string | null; blocked_at: string | null; email_unsubscribed_at: string | null; sms_unsubscribed_at: string | null } | null }

const unanswered = (err: unknown) => !(err instanceof PostShibaError) || err.status === 0 || err.status >= 500

/** Sends one chunk. Returns what the queue should do with its row. */
export async function deliverCampaignChunk(db: SupabaseClient, client: PostShibaClient, row: OutboundRow & { idempotency_key?: string }): Promise<Outcome> {
  const campaignId = (row.payload as { campaignId?: string }).campaignId
  const key = row.idempotency_key ?? ''
  const { data: camp } = campaignId ? await db.from('campaigns').select('id, account_id, status, subject, body, mailbox_id, email_sender_id, links, html, preview_text, sender_name, send_mode').eq('id', campaignId).eq('account_id', row.account_id).maybeSingle() : { data: null }
  const campaign = camp as { id: string; status: string; subject: string; body: string; mailbox_id: string | null; email_sender_id: string | null; html?: string | null; preview_text?: string | null; sender_name?: string | null; send_mode?: 'single' | 'bulk' | null } | null
  if (!campaign || campaign.status === 'cancelled') return { state: 'sent', providerId: null }
  const reference = key || chunkKey(campaign.id, 0)

  // The recipients of this chunk were fixed when the campaign started: chunk n is always the same people.
  const n = Number(reference.split(':')[2] ?? 0)
  const { data: rows } = await db.from('campaign_recipients')
    .select('id, contact_id, claim, contact:contacts(name, email, phone, company, blocked_at, email_unsubscribed_at, sms_unsubscribed_at)')
    .eq('campaign_id', campaign.id).eq('chunk', n).eq('status', 'pending').order('id').limit(CHUNK_SIZE)
  let recipients = (rows ?? []) as unknown as RecipientRow[]
  if (recipients.length === 0) return finish(db, campaign.id, { state: 'sent', providerId: null })

  const single = campaign.send_mode === 'single'
  // A repeat after an unanswered request: ask first whether the first one was accepted.
  if (!single && row.attempts > 1) {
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

  const sender = await resolveFrom(db, row.account_id, { senderId: campaign.email_sender_id, mailboxId: campaign.mailbox_id })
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
  const branding = await showsBranding(db, row.account_id)
  const built = campaign.html
    ? buildTemplateEmail({ subject: campaign.subject, html: campaign.html, text: campaign.body, previewText: campaign.preview_text ?? '', businessName, siteUrl: SITE_URL, branding })
    : buildEmail({ subject: campaign.subject, body: campaign.body, businessName, siteUrl: SITE_URL, branding })
  const name = (campaign.sender_name || sender.name || businessName).replace(/[\p{Cc}<>"]/gu, '').trim()
  const fromHeader = name ? `"${name}" <${sender.from}>` : sender.from
  const smart = await loadSmartValues(db, { accountId: row.account_id, campaignId: campaign.id, sources: [campaign.subject, campaign.html ?? '', campaign.body, campaign.preview_text ?? ''], contactIds: recipients.map((r) => r.contact_id) })
  if (single) return sendSingly(db, client, row, campaign.id, recipients, { from: fromHeader, replyTo: sender.replyTo, tenant, built, smart })
  // Bulk has no tenant field in PostShiba's documentation, so none is sent.
  const bulk = {
    from: fromHeader,
    subject: built.subject, html: built.html, text: built.text,
    ...(sender.replyTo ? { reply_to: sender.replyTo } : {}),
    headers: { 'List-Unsubscribe': '<{{ unsubscribe_url }}>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', Precedence: 'bulk' },
    reference,
    messages: recipients.map((r) => ({
      to: r.contact!.email!.trim(),
      name: r.contact!.name ?? undefined,
      variables: { ...recipientVariables(r.contact!, { t: recipientToken(r.id), unsubscribe_url: `${SITE_URL}/api/unsubscribe/${unsubscribeToken(r.contact_id, 'email')}` }), ...smart(r.contact_id, r.contact!) },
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

/**
 * "Single" mode: one email per person through the normal send path, so each carries the workspace's tenant and
 * delivery reports match it. Each result is written as it comes, so a retry only sends who is still pending.
 */
async function sendSingly(
  db: SupabaseClient, client: PostShibaClient, row: OutboundRow, campaignId: string, recipients: RecipientRow[],
  ctx: { from: string; replyTo?: string; tenant: string; built: BuiltEmail; smart: Awaited<ReturnType<typeof loadSmartValues>> },
): Promise<Outcome> {
  const clusterId = (await metaValue('POSTSHIBA_CLUSTER_ID', db).catch(() => undefined)) || null
  const queue = [...recipients]
  const refunds = { plan: 0, credit: 0 }
  let hold: Outcome | null = null
  const record = (r: RecipientRow, values: Record<string, unknown>) =>
    db.from('campaign_recipients').upsert({ id: r.id, campaign_id: campaignId, account_id: row.account_id, contact_id: r.contact_id, ...values }, { onConflict: 'id' })

  async function worker() {
    for (;;) {
      const r = hold ? undefined : queue.shift()
      if (!r) return
      const unsubscribeUrl = `${SITE_URL}/api/unsubscribe/${unsubscribeToken(r.contact_id, 'email')}`
      const vars = { ...recipientVariables(r.contact!, { t: recipientToken(r.id), unsubscribe_url: unsubscribeUrl }), ...ctx.smart(r.contact_id, r.contact!) }
      const email: OutboundEmail = {
        from: ctx.from, to: [r.contact!.email!.trim()], subject: renderLiquid(ctx.built.subject, vars), text: renderLiquid(ctx.built.text, vars), html: renderLiquid(ctx.built.html, vars),
        ...(ctx.replyTo ? { reply_to: ctx.replyTo } : {}),
        headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', Precedence: 'bulk' },
        tenant: ctx.tenant, unique_args: { ogadesk_campaign: campaignId, ogadesk_recipient: r.id },
      }
      // The recipient's own id is the idempotency key: a repeat of this request never sends a second email.
      const outcome = await sendQueuedEmail(client, `camp-${r.id}`, { body: JSON.stringify(email), clusterId, safeRetry: Boolean(clusterId), claim: r.claim ?? 'ok' }, row.attempts)
      if (outcome.state === 'sent') await record(r, { status: 'sent', claim: r.claim, sent_at: new Date().toISOString(), provider_id: outcome.providerId })
      else if (outcome.state === 'queued') hold = outcome // refused for now: it stays pending and its allowance stays taken
      else if (outcome.state === 'uncertain') await record(r, { status: 'sent', claim: r.claim, sent_at: new Date().toISOString(), error: 'No answer from the email service' }) // may have gone: never sent again
      else {
        if (r.claim === 'ok') refunds.plan += 1
        else if (r.claim === 'credit') refunds.credit += 1
        await record(r, { status: 'failed', claim: null, error: outcome.error.slice(0, 300) })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(SINGLE_PARALLEL, recipients.length) }, worker))
  if (refunds.plan + refunds.credit > 0) await db.rpc('release_email_sends', { p_account: row.account_id, p_plan: refunds.plan, p_credit: refunds.credit })
  if (hold) return hold
  return finish(db, campaignId, { state: 'sent', providerId: null })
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
export async function finish(db: SupabaseClient, campaignId: string, outcome: Outcome): Promise<Outcome> {
  const { count } = await db.from('outbound_messages').select('id', { count: 'exact', head: true }).like('idempotency_key', `camp:${campaignId}:%`).in('status', ['queued', 'sending'])
  // This chunk's own row is still "sending" until the queue settles it, so one open row means "last".
  if ((count ?? 0) <= 1) await db.from('campaigns').update({ status: 'sent', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', campaignId).eq('status', 'sending')
  return outcome
}
