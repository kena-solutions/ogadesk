// One run of a repeating email or SMS broadcast: an ordinary campaign, made from the template as it is now.
// Service-role client; the schedule row carries the account.

import type { SupabaseClient } from '@supabase/supabase-js'

import { AccountSuspendedError, assertAccountNotSuspended } from '@/lib/auth/suspension'
import { assertFeature, FeatureLockedError } from '@/lib/billing/entitlements'
import { parseStoredAudience, type AudienceConfig } from '@/lib/broadcast-audience'
import { scheduledAudience, type ScheduleRow } from '@/lib/broadcasts/scheduler'
import { channelState } from '@/lib/channels/access'
import { CampaignError, createCampaign, startCampaign } from '@/lib/channels/email/campaign'
import { smsAccess } from '@/lib/channels/sms/access'
import { createSmsCampaign } from '@/lib/channels/sms/campaign'

export type CampaignChannel = 'email' | 'sms'

/**
 * 'sent' = a campaign was started. 'no_dates' = a contact-date repeat with nobody today, which is normal.
 * The rest are runs that could not happen: nobody to reach, the template is gone or not ready, or the
 * workspace can no longer send this way (channel, plan, sender).
 */
export type RunOutcome = 'sent' | 'no_dates' | 'no_contacts' | 'template' | 'unavailable'

export async function campaignChannelOpen(db: SupabaseClient, accountId: string, channel: CampaignChannel): Promise<boolean> {
  return channel === 'sms' ? (await smsAccess(db, accountId)).enabled : (await channelState(db, accountId)).visible.includes('email')
}

export async function runCampaignRepeat(db: SupabaseClient, s: ScheduleRow, runAt: Date): Promise<RunOutcome> {
  const channel: CampaignChannel = s.channel === 'sms' ? 'sms' : 'email'
  const templateId = channel === 'sms' ? s.sms_template_id : s.email_template_id
  if (!templateId) return 'template'
  try {
    await assertAccountNotSuspended(db, s.account_id)
    await assertFeature(db, s.account_id, 'broadcast_recurring')
  } catch (err) {
    if (err instanceof AccountSuspendedError || err instanceof FeatureLockedError) return 'unavailable'
    throw err
  }
  if (!(await campaignChannelOpen(db, s.account_id, channel))) return 'unavailable'

  let audience: AudienceConfig = { ...parseStoredAudience(s.audience_filter), contactIds: s.audience_contact_ids ?? undefined }
  if (s.frequency === 'contact_date') {
    const contacts = await scheduledAudience(db, s, s, runAt)
    if (contacts.length === 0) return 'no_dates'
    audience = { type: 'contacts', contactIds: contacts.map((c) => c.id) }
  }

  let campaignId: string | null = null
  try {
    const common = { name: s.name, templateId, audience, permissionConfirmed: true }
    const { id } =
      channel === 'sms'
        ? await createSmsCampaign(db, s.account_id, s.user_id, { ...common, senderId: s.sms_sender_id })
        : await createCampaign(db, s.account_id, s.user_id, {
            ...common,
            emailSenderId: s.email_sender_id,
            skipBadAddresses: (s.audience_filter as { skipBadEmails?: boolean } | null)?.skipBadEmails === true,
          })
    campaignId = id
    await startCampaign(db, s.account_id, id)
    return 'sent'
  } catch (err) {
    // Nothing left: the draft would only clutter the list.
    if (campaignId) await db.from('campaigns').delete().eq('id', campaignId).eq('account_id', s.account_id).eq('status', 'draft')
    if (!(err instanceof CampaignError)) throw err
    if (err.code === 'no_recipients') return 'no_contacts'
    if (err.code === 'no_mailbox' || err.code === 'no_sender') return 'unavailable'
    return 'template'
  }
}
