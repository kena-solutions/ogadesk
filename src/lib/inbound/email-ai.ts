import type { SupabaseClient } from '@supabase/supabase-js'

import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { EMAIL_REPLY_CAP } from '@/lib/ai/defaults'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import type { InboundEmail } from '@/lib/channels/email/inbound'
import { noteAiSkip, type AiSkipReason } from '@/lib/ai/skip-reason'

// ============================================================
// The AI answering an email. Two auto-responders can answer each other forever, so an email is only
// answered when a person plausibly wrote it: not a machine's message (forwards, auto-replies, bounces,
// newsletters), not a no-reply address, not one that failed SPF/DKIM (a spoofed sender would get our
// reply), and not from one of the workspace's own addresses. The agent's per-chat reply limit still applies,
// and email always has one (EMAIL_REPLY_CAP in ai/defaults).
// ============================================================

const NO_REPLY = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?|alerts?|daemon|system|auto(mated)?)([-_.+].*)?$/i

export function isNoReplyAddress(email: string): boolean {
  const local = email.split('@')[0] ?? ''
  return NO_REPLY.test(local)
}

/** Pure: why the AI will not answer this email, or null when it may. `own` = hosts the workspace receives or sends mail on. */
export function emailSkipReason(email: Pick<InboundEmail, 'automated' | 'unverified' | 'fromEmail'>, own: string[]): AiSkipReason | null {
  if (email.automated) return 'automated_email'
  if (email.unverified) return 'unverified_sender'
  if (isNoReplyAddress(email.fromEmail)) return 'no_reply_address'
  const host = email.fromEmail.split('@')[1]?.toLowerCase() ?? ''
  return own.some((d) => host === d || host.endsWith(`.${d}`)) ? 'own_address' : null
}

/** Pure: can this email be answered by the AI at all? */
export function aiMayAnswerEmail(email: Pick<InboundEmail, 'automated' | 'unverified' | 'fromEmail'>, own: string[]): boolean {
  return emailSkipReason(email, own) === null
}

/** The hosts the workspace receives or sends mail on: mail from them is never answered. */
export async function ownEmailHosts(db: SupabaseClient, accountId: string): Promise<string[]> {
  const { data } = await db.from('email_sending_domains').select('domain').eq('account_id', accountId)
  const { data: boxes } = await db.from('email_mailboxes').select('host').eq('account_id', accountId)
  return [...((data ?? []) as { domain: string }[]).map((d) => d.domain), ...((boxes ?? []) as { host: string }[]).map((b) => b.host)].map((d) => d.toLowerCase())
}

/** Hands a stored email to the AI. Never throws: the mail is already safe in the Inbox. */
export async function answerEmailWithAi(db: SupabaseClient, accountId: string, email: InboundEmail, where: { conversationId: string; contactId: string; messageId: string }): Promise<boolean> {
  try {
    const skip = emailSkipReason(email, await ownEmailHosts(db, accountId))
    if (skip) {
      await noteAiSkip(db, where.conversationId, skip)
      return false
    }
    await dispatchInboundToAiReply({
      accountId,
      conversationId: where.conversationId,
      contactId: where.contactId,
      configOwnerUserId: await resolveAuditUserId(db, accountId),
      inboundMessageId: where.messageId,
    })
    return true
  } catch (err) {
    console.error('[email] AI reply failed:', err instanceof Error ? err.message : err)
    return false
  }
}
