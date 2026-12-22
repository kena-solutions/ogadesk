import type { SupabaseClient } from '@supabase/supabase-js'

// Which addresses each mailbox also forwards to. Kept apart from forward.ts so the mailbox list can read it
// without pulling in the sending code.

export interface MailboxForward {
  address: string
  confirmed: boolean
}

/** The forward addresses of every mailbox in the workspace, by mailbox id. Never includes the tokens. */
export async function listForwards(db: SupabaseClient, accountId: string): Promise<Map<string, MailboxForward[]>> {
  const { data } = await db.from('email_mailbox_forwards').select('mailbox_id, address, confirmed_at').eq('account_id', accountId).order('created_at', { ascending: true })
  const out = new Map<string, MailboxForward[]>()
  for (const r of (data ?? []) as { mailbox_id: string; address: string; confirmed_at: string | null }[]) {
    out.set(r.mailbox_id, [...(out.get(r.mailbox_id) ?? []), { address: r.address, confirmed: Boolean(r.confirmed_at) }])
  }
  return out
}
