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

/** An address the workspace can send from, and which row it is. */
export interface FromOption {
  address: string
  name: string | null
  senderId: string | null
  mailboxId: string | null
}

/** Every address that can be used as From: verified senders first, then mailboxes, oldest first. The first is the default. */
export async function listFromOptions(db: SupabaseClient, accountId: string): Promise<FromOption[]> {
  const [senders, boxes] = await Promise.all([
    db.from('email_senders').select('id, local_part, name, domain:email_sending_domains!inner(domain, sending_allowed)').eq('account_id', accountId).eq('domain.sending_allowed', true).order('created_at'),
    db.from('email_mailboxes').select('id, local_part, host, address, sender_name, domain:email_sending_domains!inner(domain, sending_allowed)').eq('account_id', accountId).eq('domain.sending_allowed', true).order('created_at'),
  ])
  const out: FromOption[] = []
  for (const s of (senders.data ?? []) as unknown as { id: string; local_part: string; name: string; domain: { domain: string; sending_allowed: boolean } }[]) {
    if (s.domain.sending_allowed) out.push({ address: `${s.local_part}@${s.domain.domain}`, name: s.name, senderId: s.id, mailboxId: null })
  }
  for (const b of (boxes.data ?? []) as unknown as { id: string; local_part: string; host: string; address: string; sender_name: string | null; domain: { domain: string; sending_allowed: boolean } }[]) {
    if (!b.domain.sending_allowed) continue
    out.push({ address: b.host === b.domain.domain ? b.address : `${b.local_part}@${b.domain.domain}`, name: b.sender_name, senderId: null, mailboxId: b.id })
  }
  return out
}

/** The option for an address someone typed (case does not matter), or null when it is not one of the workspace's. */
export async function pickFrom(db: SupabaseClient, accountId: string, address: string): Promise<{ option: FromOption | null; options: FromOption[] }> {
  const options = await listFromOptions(db, accountId)
  const want = address.trim().toLowerCase()
  return { option: options.find((o) => o.address.toLowerCase() === want) ?? null, options }
}
