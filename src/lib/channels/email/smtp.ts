import type { SupabaseClient } from '@supabase/supabase-js'

import { assertAccountNotSuspended } from '@/lib/auth/suspension'
import { getEntitlements } from '@/lib/billing/entitlements'
import { metaValue } from '@/lib/platform-config'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'

import { emailUsage } from './credits'
import { EmailDomainError, listEmailDomains } from './domains'
import { PostShibaError, type PostShibaClient } from './postshiba'

// One SMTP login per workspace, for its own apps. PostShiba scopes it to the workspace's tenant.
// Off until the platform admin switches it on. Service-role client, account id already authorised.

export const SMTP_HOST = 'smtp.postshiba.com'
export const SMTP_PORT = 587

export interface SmtpState {
  /** Why a login cannot be created: switched off platform-wide, not a paid plan, or no connected domain. */
  reason: 'off' | 'plan' | 'domain' | null
  host: string
  port: number
  credential: { username: string; enabled: boolean; off_reason: string | null; /** The password can be shown again after confirming. */ has_password: boolean } | null
}

interface Row {
  account_id: string
  postshiba_id: string
  cluster_id: string
  username: string
  enabled: boolean
  off_reason: string | null
  password_encrypted?: string | null
}
const COLUMNS = 'account_id, postshiba_id, cluster_id, username, enabled, off_reason, password_encrypted'

/** The admin setting: `on` for everyone, or a comma separated list of workspace ids that may use it. */
export function smtpAllowed(setting: string | null | undefined, accountId: string): boolean {
  const value = (setting ?? '').trim().toLowerCase()
  return value === 'on' || value.split(',').some((id) => id.trim() === accountId.toLowerCase())
}

async function cluster(db: SupabaseClient, accountId: string): Promise<string | null> {
  const [on, id] = await Promise.all([metaValue('POSTSHIBA_SMTP_ENABLED', db), metaValue('POSTSHIBA_CLUSTER_ID', db)])
  return id && smtpAllowed(on, accountId) ? id : null
}

/** A paid, current subscription: not Free, trialing, lapsed or suspended. */
async function isPaid(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data } = await db.from('account_subscriptions').select('plan_id, status').eq('account_id', accountId).maybeSingle()
  const sub = data as { plan_id: string; status: string } | null
  if (!sub || sub.plan_id === 'free' || sub.status !== 'active') return false
  try {
    await assertAccountNotSuspended(db, accountId)
  } catch {
    return false
  }
  return true
}

async function getRow(db: SupabaseClient, accountId: string): Promise<Row | null> {
  const { data } = await db.from('email_smtp_credentials').select(COLUMNS).eq('account_id', accountId).not('postshiba_id', 'is', null).maybeSingle()
  return (data as Row | null) ?? null
}

export async function getSmtp(db: SupabaseClient, accountId: string): Promise<SmtpState> {
  const [on, row, paid, domains] = await Promise.all([cluster(db, accountId), getRow(db, accountId), isPaid(db, accountId), listEmailDomains(db, accountId)])
  return {
    reason: !on ? 'off' : !paid ? 'plan' : !domains.some((d) => d.sending_allowed) ? 'domain' : null,
    host: SMTP_HOST,
    port: SMTP_PORT,
    credential: row ? { username: row.username, enabled: row.enabled, off_reason: row.off_reason, has_password: Boolean(row.password_encrypted) } : null,
  }
}

/** Returns the password now; an encrypted copy is kept so an admin can show it again after confirming. */
export async function createSmtp(db: SupabaseClient, client: PostShibaClient, accountId: string): Promise<{ username: string; password: string }> {
  const clusterId = await cluster(db, accountId)
  if (!clusterId || !(await isPaid(db, accountId))) throw new EmailDomainError('unavailable', 403)
  const { data: tenant } = await db.from('email_tenants').select('postshiba_tenant_id').eq('account_id', accountId).maybeSingle()
  const tenantId = (tenant as { postshiba_tenant_id?: string } | null)?.postshiba_tenant_id
  if (!tenantId || !(await listEmailDomains(db, accountId)).some((d) => d.sending_allowed)) throw new EmailDomainError('not_ready', 409)

  // Claimed first: two clicks must not leave a second login alive at PostShiba.
  const { error: claim } = await db.from('email_smtp_credentials').insert({ account_id: accountId, cluster_id: clusterId })
  if (claim) throw new EmailDomainError(claim.code === '23505' ? 'limit' : 'provider', claim.code === '23505' ? 409 : 502)
  let made: { id: string; username: string; password?: string } | null = null
  try {
    made = await client.createSmtpCredential(clusterId, tenantId)
    if (!made.password) throw new PostShibaError('no password in the answer', 502)
    const { error } = await db.from('email_smtp_credentials').update({ postshiba_id: made.id, username: made.username, password_encrypted: encrypt(made.password) }).eq('account_id', accountId)
    if (error) throw new Error(`Could not save the login: ${error.message}`)
    return { username: made.username, password: made.password }
  } catch (err) {
    if (made?.id) await client.disableSmtpCredential(clusterId, made.id).catch(() => undefined)
    await db.from('email_smtp_credentials').delete().eq('account_id', accountId)
    if (!(err instanceof PostShibaError)) throw err
    console.error('[email-smtp] create failed:', err.status, err.message)
    throw new EmailDomainError('provider', 502)
  }
}

/** The stored password, or null for a login made before it was kept. The caller has already confirmed the person. */
export async function revealSmtpPassword(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data } = await db.from('email_smtp_credentials').select('password_encrypted').eq('account_id', accountId).not('postshiba_id', 'is', null).maybeSingle()
  const stored = (data as { password_encrypted?: string | null } | null)?.password_encrypted
  if (!stored) return null
  try {
    return decrypt(stored)
  } catch {
    return null
  }
}

export async function removeSmtp(db: SupabaseClient, client: PostShibaClient, accountId: string): Promise<void> {
  const row = await getRow(db, accountId)
  if (!row) return
  try {
    await client.disableSmtpCredential(row.cluster_id, row.postshiba_id)
  } catch (err) {
    if (!(err instanceof PostShibaError)) throw err
    if (err.status !== 404) {
      console.error('[email-smtp] delete failed:', err.status, err.message)
      throw new EmailDomainError('provider', 502)
    }
  }
  await db.from('email_smtp_credentials').delete().eq('account_id', accountId)
}

async function switchLogin(db: SupabaseClient, client: PostShibaClient, row: Row, offReason: 'limit' | 'plan' | null): Promise<void> {
  if (offReason) await client.disableSmtpCredential(row.cluster_id, row.postshiba_id)
  else await client.enableSmtpCredential(row.cluster_id, row.postshiba_id)
  await db.from('email_smtp_credentials').update({ enabled: !offReason, off_reason: offReason }).eq('account_id', row.account_id)
}

const planLimits = async (db: SupabaseClient, accountId: string) => {
  const { limits } = await getEntitlements(db, accountId)
  const cap = (k: 'emails_per_day' | 'emails_per_month') => (typeof limits[k] === 'number' ? (limits[k] as number) : null)
  return { daily: cap('emails_per_day'), monthly: cap('emails_per_month') }
}

/** Counts one email a PostShiba tenant sent over SMTP, and switches the login off when nothing is left. */
export async function countSmtpSend(db: SupabaseClient, client: PostShibaClient | null, tenantId: string, eventId: string): Promise<void> {
  const { data: tenant } = await db.from('email_tenants').select('account_id').eq('postshiba_tenant_id', tenantId).maybeSingle()
  const accountId = (tenant as { account_id?: string } | null)?.account_id
  if (!accountId) return
  const row = await getRow(db, accountId)
  if (!row) return
  const { daily, monthly } = await planLimits(db, accountId)
  const { data: result, error } = await db.rpc('record_smtp_send', { p_account: accountId, p_event: eventId, p_daily: daily, p_monthly: monthly })
  if (error) throw new Error(`record_smtp_send: ${error.message}`)
  if (result === 'over' && row.enabled && client) await switchLogin(db, client, row, 'limit')
}

/** Cron: switch logins off after a downgrade or suspension, and back on when a new period (or a top-up) allows. */
export async function syncSmtp(db: SupabaseClient, client: PostShibaClient): Promise<number> {
  await db.from('email_smtp_events').delete().lt('created_at', new Date(Date.now() - 45 * 86_400_000).toISOString())
  const { data } = await db.from('email_smtp_credentials').select(COLUMNS).not('postshiba_id', 'is', null).limit(500)
  let changed = 0
  for (const row of (data ?? []) as Row[]) {
    try {
      let off: 'limit' | 'plan' | null = null
      if (!(await isPaid(db, row.account_id)) || !(await cluster(db, row.account_id))) off = 'plan'
      else {
        const [{ daily, monthly }, used] = await Promise.all([planLimits(db, row.account_id), emailUsage(db, row.account_id)])
        const full = (daily !== null && used.today >= daily) || (monthly !== null && used.month >= monthly)
        if (full && used.balance === 0) off = 'limit'
      }
      if (off === row.off_reason && !off === row.enabled) continue
      await switchLogin(db, client, row, off)
      changed += 1
    } catch (err) {
      console.error('[email-smtp] sync failed:', row.account_id, err instanceof Error ? err.message : err)
    }
  }
  return changed
}
