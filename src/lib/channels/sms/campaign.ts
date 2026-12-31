import type { SupabaseClient } from '@supabase/supabase-js'

import type { AudienceConfig } from '@/lib/broadcast-audience'
import { findLinks } from '@/lib/campaigns/content'
import { loadSmartValues } from '@/lib/campaigns/smart-tags'
import { saveShortCodes, stopLink, trackedLink } from '@/lib/campaigns/short-codes'
import { skipReason } from '@/lib/campaigns/unsubscribe'
import { CampaignError, finish } from '@/lib/channels/email/campaign'
import type { OutboundRow, Outcome } from '@/lib/outbound/queue'

import { buildSms, trackLinks } from './estimate'
import { preferSender } from './sender-pick'
import { sendGate } from './limits'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import { AtError, parseCost, verdictFor, type AtClient } from './africastalking'
import { loadRates, rateFor, smsNumber, type CountryRate } from './rates'
import { applyContactValues } from '@/lib/templates/contact-values'
import { fillParams } from '@/lib/templates/params'
import { smsLength } from './segments'

// SMS campaigns. They share the campaign tables and the chunking of email campaigns (startCampaign); this file
// makes the draft and sends a chunk. Each person's text is built and sent on its own, because it can carry
// their name, and the ledger rule is "at most once": a recipient is marked sent before the request leaves, so a
// crash or a missing answer never sends a second text.

/** How many of a chunk's texts are in flight at once. */
const PARALLEL = 8

export interface SmsCampaignInput {
  name: string
  templateId: string
  audience: AudienceConfig
  permissionConfirmed?: boolean
  senderId?: string | null
  /** Replaces the template's contact tags, for a campaign of one person (a form's welcome). */
  contactValues?: Record<string, string>
}

interface SenderRow { id: string; value: string; kind: 'alphanumeric' | 'shortcode'; countries: string[]; is_default: boolean }

/**
 * The sender a campaign uses: the one chosen (null when it is not on), else the template's own, else the default or
 * first one that is switched on.
 */
export async function pickSender(db: SupabaseClient, senderId?: string | null, templateSenderId?: string | null): Promise<SenderRow | null> {
  const all = await listSmsSenders(db)
  if (senderId) return all.find((s) => s.id === senderId) ?? null
  return preferSender(all, templateSenderId)
}


/** The sender IDs that can send to a country (an empty country list means everywhere): the default first, then oldest first. */
export async function listSmsSenders(db: SupabaseClient, country?: string): Promise<SenderRow[]> {
  const { data } = await db.from('sms_sender_ids').select('id, value, kind, countries, is_default').eq('enabled', true).order('is_default', { ascending: false }).order('created_at')
  return ((data ?? []) as SenderRow[]).filter((s) => !country || s.countries.length === 0 || s.countries.includes(country))
}

/** The sender ID with this text (case does not matter) among those valid for the country, or null. */
export async function senderFor(db: SupabaseClient, value: string, country?: string): Promise<{ sender: SenderRow | null; options: SenderRow[] }> {
  const options = await listSmsSenders(db, country)
  const want = value.trim().toLowerCase()
  return { sender: options.find((s) => s.value.toLowerCase() === want) ?? null, options }
}

/** Saves a draft from a ready SMS template. The template's text is copied, so editing it later changes nothing here. */
export async function createSmsCampaign(db: SupabaseClient, accountId: string, userId: string | null, input: SmsCampaignInput): Promise<{ id: string }> {
  const name = input.name?.trim().slice(0, 200)
  if (!name) throw new CampaignError('invalid', 'A name is needed.')
  const { data: tpl } = await db.from('sms_templates').select('id, body, status, category, sender_id').eq('id', input.templateId).eq('account_id', accountId).maybeSingle()
  const t = tpl as { id: string; body: string; status: string; category?: string; sender_id?: string | null } | null
  if (!t) throw new CampaignError('not_found', 'That template was not found.')
  if (t.status !== 'ready') throw new CampaignError('invalid', 'Only a template that is ready can be sent.')
  if (t.category === 'transactional') throw new CampaignError('invalid', 'Transactional templates are sent through the API, not in a broadcast.')
  const sender = await pickSender(db, input.senderId, t.sender_id)
  if (!sender) throw new CampaignError('no_sender', 'No sender ID is available yet.')
  // A {{param.x}} tag has no value in a broadcast: it becomes its fallback, or nothing, never raw text.
  const text = applyContactValues(fillParams(t.body, {}), input.contactValues ?? {}).trim()
  const { data, error } = await db.from('campaigns').insert({
    account_id: accountId, created_by: userId, channel: 'sms', name, body: text, links: findLinks(text), sms_template_id: t.id, sender_id: sender.id,
    audience_filter: input.audience as unknown as Record<string, unknown>, permission_confirmed: true,
  }).select('id').single()
  if (error || !data) throw new Error(`Could not save the campaign: ${error?.message ?? 'unknown'}`)
  return { id: (data as { id: string }).id }
}

interface Recipient {
  id: string
  contact_id: string
  credits_free?: number | null
  credits_paid?: number | null
  contact: { id: string; name: string | null; email: string | null; phone: string | null; blocked_at: string | null; email_unsubscribed_at: string | null; sms_unsubscribed_at: string | null } | null
}

const CHUNK_MAX = 1000
const hold = (waitMs: number, error: string): Outcome => ({ state: 'queued', waitMs, throttled: false, error })

/** Sends one chunk of an SMS campaign. Returns what the queue should do with its row. */
export async function deliverSmsChunk(db: SupabaseClient, at: AtClient, row: OutboundRow & { idempotency_key?: string }): Promise<Outcome> {
  const campaignId = (row.payload as { campaignId?: string }).campaignId
  const { data: camp } = campaignId
    ? await db.from('campaigns').select('id, status, body, sender_id, links').eq('id', campaignId).eq('account_id', row.account_id).eq('channel', 'sms').maybeSingle()
    : { data: null }
  const campaign = camp as { id: string; status: string; body: string; sender_id: string | null; links?: string[] | null } | null
  if (!campaign || campaign.status === 'cancelled') return { state: 'sent', providerId: null }

  const n = Number((row.idempotency_key ?? '').split(':')[2] ?? 0)
  const { data: rows } = await db.from('campaign_recipients')
    .select('id, contact_id, credits_free, credits_paid, contact:contacts(id, name, email, phone, company, blocked_at, email_unsubscribed_at, sms_unsubscribed_at)')
    .eq('campaign_id', campaign.id).eq('chunk', n).eq('status', 'pending').order('id').limit(CHUNK_MAX)
  const recipients = (rows ?? []) as unknown as Recipient[]
  if (recipients.length === 0) return finish(db, campaign.id, { state: 'sent', providerId: null })

  const gate = await sendGate(db, row.account_id)
  if (gate && gate.room === 0) return hold(gate.waitMs, gate.reason)
  const sender = await pickSender(db, campaign.sender_id)
  if (!sender) return hold(600_000, 'No SMS sender ID is available.')
  const rates = await loadRates(db)

  const update = (id: string, values: Record<string, unknown>) => db.from('campaign_recipients').update(values).eq('id', id).eq('account_id', row.account_id)
  // A person who had credits taken in an earlier attempt and is now skipped gets them back.
  const skip = async (r: Recipient, reason: string) => {
    const free = r.credits_free ?? 0
    const paid = r.credits_paid ?? 0
    if (free + paid > 0) await db.rpc('release_sms_credits', { p_account: row.account_id, p_free: free, p_paid: paid })
    return update(r.id, { status: 'skipped', skip_reason: reason, credits_free: 0, credits_paid: 0 })
  }
  const queue = gate ? recipients.slice(0, gate.room) : [...recipients]
  const leftover = gate ? recipients.length - queue.length : 0
  let stop: Outcome | null = null
  const hasLinks = (campaign.links ?? []).length > 0
  // Saved before any credits are taken or anything is sent.
  const unsaved = await saveShortCodes(db, queue.flatMap((r) => [
    ...(r.contact ? [{ kind: 'stop' as const, refId: r.contact.id }] : []),
    ...(hasLinks ? [{ kind: 'link' as const, refId: r.id }] : []),
  ]))
  if (unsaved) return hold(120_000, unsaved)
  const smart = await loadSmartValues(db, { accountId: row.account_id, campaignId: campaign.id, sources: [campaign.body], contactIds: queue.map((r) => r.contact_id) })

  // Tell the workspace's own systems (their webhooks) about a text that never left, like a delivery report does.
  const notifyFailed = (r: Recipient, contact: { id: string; phone?: string | null }, why: string) =>
    dispatchWebhookEvent(db, row.account_id, 'message.status_updated', {
      channel: 'sms', campaign_id: campaign!.id, recipient_id: r.id, contact_id: contact.id, to: contact.phone ?? null,
      status: 'failed', timestamp: new Date().toISOString(), error: { title: why, details: null },
    })

  async function one(r: Recipient) {
    const contact = r.contact
    const reason = !contact ? 'no_address' : skipReason(contact, 'sms')
    if (!contact || reason) return void (await skip(r, reason ?? 'no_address'))
    const number = smsNumber(contact.phone)
    if (!number) return void (await skip(r, 'invalid_number'))
    const rate: CountryRate | null = rateFor(rates, number)
    if (!rate?.allowed || (sender!.countries.length > 0 && !sender!.countries.includes(rate.country))) return void (await skip(r, 'country'))

    const links = campaign!.links ?? []
    const built = buildSms(campaign!.body, contact, stopLink(contact.id), smart(r.contact_id, contact))
    const text = links.length ? trackLinks(built, links, (i) => trackedLink(r.id, i)) : built
    const { parts } = smsLength(text)
    const credits = parts * rate.credits_per_part
    const { data: got, error } = await db.rpc('claim_sms_credits_for', { p_account: row.account_id, p_n: credits, p_recipient: r.id, p_parts: parts })
    if (error) {
      stop = hold(120_000, error.message)
      return
    }
    if (!got) return void (await skip(r, 'no_credits'))
    const spent = got as { free: number; paid: number }
    const refund = () => db.rpc('release_sms_credits', { p_account: row.account_id, p_free: spent.free, p_paid: spent.paid })

    // Marked sent before the request: from here a crash or a missing answer can never send this person a second text.
    await update(r.id, { status: 'sent', sent_at: new Date().toISOString(), parts, credits_free: spent.free, credits_paid: spent.paid })
    try {
      const [result] = await at.send({ message: text, senderId: sender!.value, to: [number] })
      const verdict = result ? verdictFor(result.statusCode) : null
      if (!result || !verdict) {
        // Answered, but about nobody: unclear whether it went. Never sent again.
        await update(r.id, { error: 'The SMS service gave no result for this number' })
      } else if (verdict.kind === 'accepted') {
        const cost = parseCost(result.cost)
        await update(r.id, { provider_id: result.messageId || null, error: null, ...(cost ? { cost_amount: cost.amount, cost_currency: cost.currency } : {}) })
      } else if (verdict.kind === 'rejected') {
        await refund()
        await update(r.id, { status: 'failed', error: verdict.reason, credits_free: 0, credits_paid: 0 })
        await db.from('campaign_events').insert({ account_id: row.account_id, campaign_id: campaign!.id, recipient_id: r.id, channel: 'sms', type: 'failed', reason: verdict.reason, event_id: `smsrej:${r.id}` })
        await notifyFailed(r, contact, verdict.reason)
        if (verdict.optOut) await db.from('contacts').update({ sms_unsubscribed_at: new Date().toISOString() }).eq('id', contact.id).is('sms_unsubscribed_at', null)
      } else {
        // Our own account cannot send right now (no balance, risk hold) or AT could not take it: nothing left, so put it back.
        await refund()
        await update(r.id, { status: 'pending', sent_at: null, parts: null, credits_free: 0, credits_paid: 0 })
        if (verdict.kind === 'account') console.error('[sms] our Africa\'s Talking account cannot send:', verdict.reason)
        stop = hold(verdict.kind === 'account' ? 1_800_000 : 300_000, verdict.reason)
      }
    } catch (err) {
      const http = err instanceof AtError && err.status >= 400 && err.status < 600 ? err.status : 0
      if (http) {
        // The service answered with an HTTP error: the request was refused, so nothing went out and nothing is charged.
        await refund()
        if (http === 401 || http === 403 || http === 408 || http === 429) {
          const account = http === 401 || http === 403
          await update(r.id, { status: 'pending', sent_at: null, parts: null, credits_free: 0, credits_paid: 0, error: null })
          if (account) console.error(`[sms] the SMS service refused our credentials (${http})`)
          stop = hold(account ? 1_800_000 : 300_000, `The SMS service answered ${http}`)
        } else {
          const why = http >= 500 ? `The SMS service had a problem (${http}). The text was not sent and you were not charged.` : `The SMS service refused the request (${http}). Check the SMS settings.`
          console.error(`[sms] the SMS service answered ${http}; check the send address and key`)
          await update(r.id, { status: 'failed', error: why, credits_free: 0, credits_paid: 0 })
          await db.from('campaign_events').insert({ account_id: row.account_id, campaign_id: campaign!.id, recipient_id: r.id, channel: 'sms', type: 'failed', reason: why, event_id: `smsrej:${r.id}` })
          await notifyFailed(r, contact, why)
        }
        return
      }
      // No answer, or one we could not read: it may have gone, so it keeps its credits and is never sent again.
      await update(r.id, { error: err instanceof AtError && err.status === 0 ? 'No answer from the SMS service' : err instanceof Error ? err.message.slice(0, 200) : 'No answer from the SMS service' })
    }
  }

  async function worker() {
    for (;;) {
      const r = stop ? undefined : queue.shift()
      if (!r) return
      await one(r)
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, recipients.length) }, worker))
  if (stop) return stop
  if (gate && leftover > 0) return hold(gate.waitMs, gate.reason)
  return finish(db, campaign.id, { state: 'sent', providerId: null })
}
