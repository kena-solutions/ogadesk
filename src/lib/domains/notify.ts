// The emails a domain sends its workspace: it is live, it has been stuck for a day, or we gave up on it.

import type { SupabaseClient } from '@supabase/supabase-js'

import { isEmailEnabled } from '@/lib/crm/registry'
import { person, queue, sender } from '@/lib/email/queue'
import { renderEmail } from '@/lib/email/render'

import { lookup } from './dns'
import type { DomainConfig, DomainEvent, DomainRow } from './service'
import { registeredDomain } from './names'

/** To the owner and admins, once per domain and event (again only after a fresh 72 hours). */
export async function emailDomainNotice(db: SupabaseClient, config: DomainConfig, row: DomainRow, event: DomainEvent): Promise<number> {
  const from = await sender()
  if (!row.account_id || !(await isEmailEnabled()) || !from) return 0
  // A root domain we never got nameservers for is our failure, not something the owner can fix.
  const cause =
    row.kind === 'root' && !row.details.nameservers?.length
      ? 'ours'
      : (row.details.waiting ?? (row.verified_at ? 'certificate' : row.kind === 'root' ? 'nameservers' : 'txt'))
  const current =
    event !== 'live' && cause === 'nameservers'
      ? (await lookup(registeredDomain(row.hostname), 'NS').catch(() => [])).map((r) => r.content).join(', ')
      : ''
  const { data } = await db.from('account_members').select('user_id').eq('account_id', row.account_id).in('account_role', ['owner', 'admin'])
  let queued = 0
  for (const m of (data ?? []) as { user_id: string }[]) {
    const who = await person(db, m.user_id)
    if (!who) continue
    const rendered = await renderEmail('domain_status', who.locale, {
      name: who.name,
      domain: row.hostname,
      state: event,
      cause,
      target: config.target,
      nameservers: (row.details.nameservers ?? []).join(', '),
      current,
    })
    const ok = await queue(
      db,
      { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['domain_status'] },
      `once:domain_${event}:${row.id}:${event === 'live' ? '' : (row.expires_at ?? '')}:${m.user_id}`,
      { userId: m.user_id, accountId: row.account_id },
    )
    if (ok) queued += 1
  }
  return queued
}
