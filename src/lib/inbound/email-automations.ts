import type { SupabaseClient } from '@supabase/supabase-js'

import { runAutomationsForTrigger } from '@/lib/automations/engine'
import type { InboundEmail } from '@/lib/channels/email/inbound'

import { emailSkipReason, ownEmailHosts } from './email-ai'
import { automationTriggersFor } from './web-chat-react'

/**
 * The message triggers for one stored email (only automations that have ticked Email run). Mail a machine
 * sent, a no-reply address, a spoofed sender or one of the workspace's own addresses starts nothing.
 * Never throws: the mail is already safe in the Inbox.
 */
export async function runEmailAutomations(
  db: SupabaseClient,
  accountId: string,
  email: InboundEmail,
  where: { conversationId: string; contactId: string; contactCreated: boolean; isFirstInbound: boolean },
): Promise<void> {
  try {
    if (emailSkipReason(email, await ownEmailHosts(db, accountId))) return
    for (const triggerType of automationTriggersFor({ contentConsumed: false, isFirstInbound: where.isFirstInbound, contactCreated: where.contactCreated })) {
      await runAutomationsForTrigger({
        accountId,
        triggerType,
        contactId: where.contactId,
        context: { message_text: email.text || email.subject, email_subject: email.subject, conversation_id: where.conversationId, channel: 'email' },
      })
    }
  } catch (err) {
    console.error('[email] automations failed:', err instanceof Error ? err.message : err)
  }
}
