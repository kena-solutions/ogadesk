import type { SupabaseClient } from '@supabase/supabase-js'

// Where an email comes from. A chosen sender ("Name <local@domain>", migration 183) wins; otherwise the
// mailbox, as before. Service-role client, account id already authorised.

export interface FromAddress {
  /** The bare address that goes in the From header. */
  from: string
  /** Where replies go when it differs from `from`. */
  replyTo?: string
  /** The name that goes with it; null = the caller falls back to the workspace name. */
  name: string | null
}

interface SenderRow {
  local_part: string
  name: string
  domain: { id: string; domain: string; sending_allowed: boolean }
}
interface MailboxRow {
  local_part: string
  host: string
  address: string
  sender_name: string | null
  domain: { domain: string }
}

export async function resolveFrom(db: SupabaseClient, accountId: string, pick: { senderId?: string | null; mailboxId?: string | null }): Promise<FromAddress | null> {
  if (pick.senderId) {
    const { data } = await db
      .from('email_senders')
      .select('local_part, name, domain:email_sending_domains!inner(id, domain, sending_allowed)')
      .eq('account_id', accountId)
      .eq('id', pick.senderId)
      .maybeSingle()
    const sender = data as unknown as SenderRow | null
    if (sender?.domain.sending_allowed) {
      // Replies need a mailbox to land in: use one on the same domain when the workspace has one.
      const { data: box } = await db.from('email_mailboxes').select('address').eq('account_id', accountId).eq('domain_id', sender.domain.id).order('created_at').limit(1)
      const from = `${sender.local_part}@${sender.domain.domain}`
      const replyTo = (box as { address: string }[] | null)?.[0]?.address
      return { from, replyTo: replyTo && replyTo !== from ? replyTo : undefined, name: sender.name }
    }
    // The sender is gone or its domain is not verified any more: fall through to the mailbox.
  }
  let query = db.from('email_mailboxes').select('local_part, host, address, sender_name, domain:email_sending_domains!inner(domain, sending_allowed)').eq('account_id', accountId).eq('domain.sending_allowed', true)
  if (pick.mailboxId) query = query.eq('id', pick.mailboxId)
  const { data } = await query.order('created_at').limit(1)
  const box = (data as unknown as MailboxRow[] | null)?.[0]
  if (!box) return null
  // A mailbox on a subdomain cannot send as itself: send from the connected domain and point replies back.
  const from = box.host === box.domain.domain ? box.address : `${box.local_part}@${box.domain.domain}`
  return { from, replyTo: from === box.address ? undefined : box.address, name: box.sender_name }
}
