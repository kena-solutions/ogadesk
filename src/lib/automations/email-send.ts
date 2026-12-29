import type { SupabaseClient } from '@supabase/supabase-js'

import { sendEmailMessage } from '@/lib/channels/dispatch'

/** Automated emails per conversation in 24 hours. Two auto-responders could otherwise answer each other forever. */
export const EMAIL_AUTOMATION_DAILY_CAP = 3

export async function isEmailConversation(db: SupabaseClient, accountId: string, conversationId: string): Promise<boolean> {
  const { data } = await db.from('conversations').select('channel').eq('id', conversationId).eq('account_id', accountId).maybeSingle()
  return (data as { channel?: string | null } | null)?.channel === 'email'
}

/** An automation's reply on an email thread. The caller has checked the conversation belongs to the account. */
export async function sendAutomationEmail(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  text: string,
): Promise<{ whatsapp_message_id: string }> {
  // Counts every automatic message on the thread (automations and AI alike): the cap errs on the quiet side.
  const { count, error } = await db
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'bot')
    .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
  if (error) throw new Error(`Could not check the email limit: ${error.message}`)
  if ((count ?? 0) >= EMAIL_AUTOMATION_DAILY_CAP) {
    throw new Error(`Not sent: this email conversation already got ${EMAIL_AUTOMATION_DAILY_CAP} automatic replies in 24 hours.`)
  }
  const sent = await sendEmailMessage(db, accountId, conversationId, { messageType: 'text', contentText: text, bot: true, autoSubmitted: true })
  return { whatsapp_message_id: sent.externalId }
}
