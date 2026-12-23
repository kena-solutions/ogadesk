// Remind the person who owns a chat when a promise the customer made has come due: a bell notification and an email,
// once per promise. The promise is claimed with an atomic UPDATE first, so two cron runs never remind twice.
import type { SupabaseClient } from '@supabase/supabase-js'

import { queuePromiseDueEmail } from '@/lib/email/queue'
import { wants } from '@/lib/notifications/prefs'

interface DuePromise {
  id: string
  account_id: string
  contact_id: string
  conversation_id: string | null
  what: string
  due_at: string
}

/** Assigned agent of the chat, else the workspace owner. */
export function pickRecipient(assignedAgentId: string | null, ownerUserId: string | null): string | null {
  return assignedAgentId || ownerUserId || null
}

export async function runPromiseReminders(db: SupabaseClient, opts: { limit?: number } = {}): Promise<{ due: number; reminded: number }> {
  const { data, error } = await db
    .from('customer_promises')
    .select('id, account_id, contact_id, conversation_id, what, due_at')
    .eq('status', 'open')
    .is('reminded_at', null)
    .lte('due_at', new Date().toISOString())
    .order('due_at')
    .limit(opts.limit ?? 50)
  if (error) {
    console.error('[promises] listing due promises failed:', error.message)
    return { due: 0, reminded: 0 }
  }
  const list = (data ?? []) as DuePromise[]
  let reminded = 0
  for (const p of list) {
    try {
      const { data: claimed } = await db
        .from('customer_promises')
        .update({ reminded_at: new Date().toISOString() })
        .eq('id', p.id)
        .is('reminded_at', null)
        .select('id')
      if (!claimed?.length) continue

      const [{ data: acct }, { data: contact }, conv] = await Promise.all([
        db.from('accounts').select('owner_user_id, timezone').eq('id', p.account_id).maybeSingle(),
        db.from('contacts').select('name, phone').eq('id', p.contact_id).maybeSingle(),
        p.conversation_id
          ? db.from('conversations').select('assigned_agent_id').eq('id', p.conversation_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ])
      const a = acct as { owner_user_id: string | null; timezone: string | null } | null
      const c = contact as { name: string | null; phone: string | null } | null
      const userId = pickRecipient((conv.data as { assigned_agent_id: string | null } | null)?.assigned_agent_id ?? null, a?.owner_user_id ?? null)
      if (!userId) continue
      const contactName = c?.name || c?.phone || ''

      const { data: prof } = await db.from('profiles').select('notification_prefs').eq('user_id', userId).maybeSingle()
      const prefs = (prof as { notification_prefs: unknown } | null)?.notification_prefs
      if (wants(prefs, 'customer_promise_due', 'inapp')) await db.from('notifications').insert({
        account_id: p.account_id,
        user_id: userId,
        type: 'customer_promise_due',
        conversation_id: p.conversation_id,
        contact_id: p.contact_id,
        title: 'A customer promise is due',
        body: p.what.slice(0, 200),
      })
      if (wants(prefs, 'customer_promise_due', 'email')) await queuePromiseDueEmail(db, p.account_id, userId, {
        promiseId: p.id,
        contact: contactName,
        what: p.what,
        dueAt: p.due_at,
        timezone: a?.timezone || 'UTC',
        chatPath: p.conversation_id ? `/inbox?c=${p.conversation_id}` : '/contacts',
      })
      reminded++
    } catch (e) {
      console.error('[promises] reminder failed:', e instanceof Error ? e.message : e)
    }
  }
  return { due: list.length, reminded }
}
