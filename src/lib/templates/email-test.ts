import type { SupabaseClient } from '@supabase/supabase-js'

import { getEntitlements } from '@/lib/billing/entitlements'
import { showsBranding } from '@/lib/branding'
import { brandingFooter } from '@/lib/campaigns/content'
import { EmailDomainError } from '@/lib/channels/email/domains'
import { resolveFrom } from '@/lib/channels/email/from'
import { platformPostShiba } from '@/lib/channels/email/postshiba'
import { reserveOutbound, sendQueuedEmail, updateOutbound, type EmailPayload } from '@/lib/outbound/queue'
import { metaValue } from '@/lib/platform-config'
import { SITE_URL } from '@/lib/seo'

import { getEmailTemplate } from './email-templates'
import { withDeviceCss } from './html'
import { fillSample } from './variable-tags'
import { fillVariables, SAMPLE_CONTACT, type TemplateVariable } from './variables'

/** A business may send itself this many test emails a day. */
export const TESTS_PER_DAY = 5

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Sends one template to the person asking, from its own mailbox, filled in with sample contact details.
 * Counts against the plan's email allowance like any email. The day's slots are rows in the send ledger,
 * so two clicks at once can never take the same one.
 */
export async function sendTestEmail(db: SupabaseClient, accountId: string, templateId: string, to: string, now = new Date()): Promise<{ sentTo: string }> {
  const template = await getEmailTemplate(db, accountId, templateId)
  if (!template) throw new EmailDomainError('not_found', 404)
  if (!template.html.trim()) throw new EmailDomainError('invalid', 400)

  const from = await resolveFrom(db, accountId, { senderId: template.email_sender_id, mailboxId: template.mailbox_id })
  if (!from) throw new EmailDomainError('not_ready', 409)

  const [client, { data: tenantRow }, { data: account }] = await Promise.all([
    platformPostShiba(db),
    db.from('email_tenants').select('postshiba_tenant_id').eq('account_id', accountId).maybeSingle(),
    db.from('accounts').select('name, timezone').eq('id', accountId).maybeSingle(),
  ])
  const tenant = (tenantRow as { postshiba_tenant_id?: string } | null)?.postshiba_tenant_id
  if (!client || !tenant) throw new EmailDomainError('unavailable', 503)

  // A free slot for today.
  const day = now.toISOString().slice(0, 10)
  let outboundId: string | null = null
  for (let n = 1; n <= TESTS_PER_DAY && !outboundId; n++) {
    const reserved = await reserveOutbound(db, { accountId, channel: 'email', conversationId: null, key: `test:${day}:${n}` })
    if ('id' in reserved) outboundId = reserved.id
  }
  if (!outboundId) throw new EmailDomainError('limit', 409)

  const { limits } = await getEntitlements(db, accountId)
  const cap = (k: 'emails_per_day' | 'emails_per_month') => (typeof limits[k] === 'number' ? (limits[k] as number) : null)
  const { data: claim, error } = await db.rpc('claim_email_send', { p_account: accountId, p_daily: cap('emails_per_day'), p_monthly: cap('emails_per_month') })
  const fail = async (why: string) => {
    await updateOutbound(db, outboundId!, { status: 'failed', last_error: why, payload: {} })
  }
  if (error || (claim !== 'ok' && claim !== 'credit')) {
    await fail('no allowance')
    throw new EmailDomainError('limit', 409)
  }
  const release = () => db.rpc('release_email_send', { p_account: accountId, p_claim: claim })

  const values: Partial<Record<TemplateVariable, string>> = { ...SAMPLE_CONTACT, email: to }
  const business = account as { name?: string; timezone?: string } | null
  const sample = { contact: { email: to }, businessName: business?.name, timeZone: business?.timezone }
  const fill = (text: string, escape?: (s: string) => string) => fillVariables(fillSample(text, sample, escape), values)
  const name = (template.sender_name || from.name || (account as { name?: string } | null)?.name || '').replace(/[\p{Cc}<>"]/gu, '').trim()
  const preheader = template.preview_text ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(fill(template.preview_text))}</div>` : ''
  const clusterId = (await metaValue('POSTSHIBA_CLUSTER_ID', db)) || null
  const brand = (await showsBranding(db, accountId)) ? brandingFooter(SITE_URL) : { html: '', text: '' }
  const payload: EmailPayload = {
    body: JSON.stringify({
      from: name ? `"${name}" <${from.from}>` : from.from,
      to: [to],
      subject: `[Test] ${fill(template.subject)}`.slice(0, 200),
      text: `${fill(template.body)}${brand.text ? `\n${brand.text}` : ''}`,
      html: withDeviceCss(`${preheader}${fill(template.html, esc)}${brand.html}`),
      ...(from.replyTo ? { reply_to: from.replyTo } : {}),
      tenant,
    }),
    clusterId,
    safeRetry: Boolean(clusterId),
    claim: claim as string,
  }
  await updateOutbound(db, outboundId, { payload })
  const outcome = await sendQueuedEmail(client, outboundId, payload)
  if (outcome.state === 'sent') {
    await updateOutbound(db, outboundId, { status: 'sent', payload: {} })
    return { sentTo: to }
  }
  // Not accepted: the allowance goes back, unless the answer was lost and it may have gone.
  if (outcome.state !== 'uncertain') await release()
  await fail(outcome.state === 'failed' || outcome.state === 'uncertain' ? outcome.error ?? outcome.state : 'not sent')
  throw new EmailDomainError('provider', 502)
}
