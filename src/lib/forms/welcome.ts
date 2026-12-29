import type { SupabaseClient } from '@supabase/supabase-js'

import { CampaignError, createCampaign, startCampaign } from '@/lib/channels/email/campaign'
import { createSmsCampaign } from '@/lib/channels/sms/campaign'
import { sendTransactionalEmail, sendTransactionalSms, TransactionalError } from '@/lib/templates/transactional'

import type { FormSettings } from './types'

// The welcome message of a form when it is an SMS or an email (WhatsApp stays in submit.ts). A transactional template
// goes out through the same sender as the send API, with its {{param.x}} values taken from the lead's answers. A
// marketing template must carry its unsubscribe link or opt-out line, so it goes through the campaign sender as a
// campaign of one person. Returns a reason when nothing was sent on purpose, throws when a send failed.

type Welcome = NonNullable<FormSettings['welcomeTemplate']>

export interface WelcomeInput {
  formName: string
  submissionId: string
  contactId: string
  /** What the lead gave. */
  phone?: string
  email?: string
  /** Each template value, with the lead's answers filled in (empty = missing). */
  values: Record<string, string>
  /** Contact tags the form fills from the answers instead of the saved contact. */
  contactValues?: Record<string, string>
}

const TABLE = { sms: 'sms_templates', email: 'email_templates' } as const

export async function sendChannelWelcome(db: SupabaseClient, accountId: string, w: Welcome, input: WelcomeInput): Promise<string | void> {
  const channel = w.channel === 'sms' ? 'sms' : 'email'
  const to = (channel === 'sms' ? input.phone : input.email)?.trim()
  if (!to) return channel === 'sms' ? 'no phone number' : 'no email address'
  if (!w.templateId) throw new Error('The welcome message has no template. Choose one in the form settings.')

  const { data } = await db.from(TABLE[channel]).select('id, name, category, status').eq('account_id', accountId).eq('id', w.templateId).maybeSingle()
  const tpl = data as { id: string; name: string; category: string | null; status: string } | null
  if (!tpl) throw new Error('The welcome template no longer exists. Choose another one in the form settings.')
  if (tpl.status !== 'ready') throw new Error('The welcome template is not ready to send yet.')

  const own = input.contactValues && Object.keys(input.contactValues).length ? { contactValues: input.contactValues } : {}

  if (tpl.category === 'transactional') {
    const params = Object.fromEntries(Object.entries(input.values))
    const send = channel === 'sms' ? sendTransactionalSms : sendTransactionalEmail
    try {
      await send(db, accountId, { to, template: { id: tpl.id, params }, contactId: input.contactId, idempotencyKey: `form-welcome:${input.submissionId}`, ...own })
    } catch (e) {
      if (e instanceof TransactionalError) throw new Error(e.message)
      throw e
    }
    return
  }

  // Marketing: a campaign of this one lead. The name carries the submission so a retried step never sends twice.
  const name = `Form welcome: ${input.formName.slice(0, 120)} #${input.submissionId.slice(0, 8)}`
  const { data: existing } = await db.from('campaigns').select('id').eq('account_id', accountId).eq('name', name).limit(1).maybeSingle()
  if (existing) return 'already sent'
  try {
    const { id } = channel === 'sms'
      ? await createSmsCampaign(db, accountId, null, { name, templateId: tpl.id, audience: { type: 'contacts' }, permissionConfirmed: true, ...own })
      : await createCampaign(db, accountId, null, { name, templateId: tpl.id, audience: { type: 'contacts' }, permissionConfirmed: true, ...own })
    await startCampaign(db, accountId, id, { contactIds: [input.contactId] })
  } catch (e) {
    // Unsubscribed, blocked or an unusable number: the lead is simply not messaged.
    if (e instanceof CampaignError && e.code === 'no_recipients') return 'not messaged (unsubscribed, blocked or no valid address)'
    throw e
  }
}
