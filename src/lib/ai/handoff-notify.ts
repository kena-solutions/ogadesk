// Tell people when the AI hands a chat over: the assignee if there is one, else the agent's pool, else the owner and
// admins. Each person's own choice (profiles.notification_prefs) decides whether it reaches them in the app, by email,
// both or neither; everything is on by default. Never throws: a failed alert must not break the handoff.
import type { SupabaseClient } from '@supabase/supabase-js'

import { queueAiHandoffEmail } from '@/lib/email/queue'
import { wants } from '@/lib/notifications/prefs'
import type { HandoffReason } from './reply-log'

/** Assignee first; otherwise the pool; otherwise the owner and admins. Duplicates removed. */
export function pickHandoffRecipients(args: { assignee: string | null; pool: string[]; ownerId: string | null; adminIds: string[] }): string[] {
  if (args.assignee) return [args.assignee]
  if (args.pool.length > 0) return [...new Set(args.pool)]
  return [...new Set([...(args.ownerId ? [args.ownerId] : []), ...args.adminIds])]
}

export async function notifyHandoff(
  db: SupabaseClient,
  args: {
    accountId: string
    conversationId: string
    contactId: string | null
    /** The person the chat is with now (assigned by the handoff or already there), if any. */
    assignee: string | null
    pool: string[]
    reason: HandoffReason
    question: string
  },
): Promise<{ inApp: number; emailed: number }> {
  try {
    const [{ data: acct }, { data: admins }, { data: contact }] = await Promise.all([
      db.from('accounts').select('owner_user_id').eq('id', args.accountId).maybeSingle(),
      db.from('account_members').select('user_id').eq('account_id', args.accountId).in('account_role', ['owner', 'admin']),
      args.contactId ? db.from('contacts').select('name, phone').eq('id', args.contactId).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const recipients = pickHandoffRecipients({
      assignee: args.assignee,
      pool: args.pool,
      ownerId: (acct as { owner_user_id: string | null } | null)?.owner_user_id ?? null,
      adminIds: ((admins ?? []) as { user_id: string }[]).map((m) => m.user_id),
    })
    if (recipients.length === 0) return { inApp: 0, emailed: 0 }

    const { data: profiles } = await db.from('profiles').select('user_id, notification_prefs').in('user_id', recipients)
    const prefs = new Map(((profiles ?? []) as { user_id: string; notification_prefs: unknown }[]).map((p) => [p.user_id, p.notification_prefs]))
    const c = contact as { name: string | null; phone: string | null } | null
    const contactName = c?.name || c?.phone || ''
    const question = args.question.trim().slice(0, 140)
    // At most one email per person and chat per hour, so a chat bouncing back and forth does not flood an inbox.
    const handoffKey = new Date().toISOString().slice(0, 13)

    const inAppRows = recipients
      .filter((u) => wants(prefs.get(u), 'ai_handoff', 'inapp'))
      .map((user_id) => ({
        account_id: args.accountId,
        user_id,
        type: 'ai_handoff',
        conversation_id: args.conversationId,
        contact_id: args.contactId,
        title: 'A customer needs a person',
        body: question || null,
      }))
    if (inAppRows.length > 0) {
      const { error } = await db.from('notifications').insert(inAppRows)
      if (error) console.error('[ai handoff] notification failed:', error.message)
    }

    let emailed = 0
    for (const u of recipients) {
      if (!wants(prefs.get(u), 'ai_handoff', 'email')) continue
      if (await queueAiHandoffEmail(db, args.accountId, u, { conversationId: args.conversationId, handoffKey, contact: contactName, reason: args.reason, question }).catch(() => false)) emailed++
    }
    return { inApp: inAppRows.length, emailed }
  } catch (e) {
    console.error('[ai handoff] alert failed:', e instanceof Error ? e.message : e)
    return { inApp: 0, emailed: 0 }
  }
}
