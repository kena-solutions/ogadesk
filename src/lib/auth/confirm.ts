import type { SupabaseClient } from '@supabase/supabase-js'

import { passwordIsCorrect } from '@/lib/api-keys/secrets'
import { queueConfirmCodeEmail } from '@/lib/email/queue'

// ============================================================
// "Confirm it's you" before a secret is shown again (an API key, the SMTP password).
// People with a password type it. People who signed in with Google have none, so they get a
// 6-digit code by email instead. One place decides which, so every secret screen behaves the same.
// ============================================================

export type ConfirmMethod = 'password' | 'code'

const CODE_MINUTES = 10
const MAX_TRIES = 5
/** A new code can be asked for this often. */
const RESEND_SECONDS = 30

export interface ConfirmUser {
  id: string
  email?: string | null
  app_metadata?: { providers?: string[] | null; provider?: string | null } | null
}

/** Password when the account has an email+password login, otherwise (Google, and the like) an emailed code. */
export function confirmMethodOf(user: ConfirmUser): ConfirmMethod {
  const providers = user.app_metadata?.providers ?? (user.app_metadata?.provider ? [user.app_metadata.provider] : [])
  return providers.includes('email') ? 'password' : 'code'
}

const sha256 = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))).map((b) => b.toString(16).padStart(2, '0')).join('')
const hashOf = (userId: string, code: string) => sha256(`confirm:${userId}:${code}`)

/** "a***@gmail.com": enough to recognise it, not enough to learn it. */
export function maskEmail(email: string): string {
  const [local = '', host = ''] = email.split('@')
  return `${local.slice(0, 1)}***@${host}`
}

/** Emails a fresh code. 'wait' = one was sent a moment ago. */
export async function sendConfirmCode(db: SupabaseClient, user: ConfirmUser): Promise<'sent' | 'wait' | 'no_email'> {
  if (!user.email) return 'no_email'
  const { data: current } = await db.from('confirm_codes').select('created_at').eq('user_id', user.id).maybeSingle()
  const at = (current as { created_at?: string } | null)?.created_at
  if (at && Date.now() - new Date(at).getTime() < RESEND_SECONDS * 1000) return 'wait'

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0')
  const { error } = await db.from('confirm_codes').upsert({
    user_id: user.id,
    code_hash: await hashOf(user.id, code),
    attempts: 0,
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + CODE_MINUTES * 60_000).toISOString(),
  })
  if (error) throw new Error(`Could not save the code: ${error.message}`)
  const queued = await queueConfirmCodeEmail(db, user.id, user.email, code, CODE_MINUTES)
  return queued ? 'sent' : 'no_email'
}

/** True once, for the right unexpired code; wrong tries are counted and the code dies after a few. */
export async function codeIsCorrect(db: SupabaseClient, userId: string, code: string): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) return false
  const { data } = await db.from('confirm_codes').select('attempts, expires_at').eq('user_id', userId).maybeSingle()
  const row = data as { attempts: number; expires_at: string } | null
  if (!row || new Date(row.expires_at).getTime() < Date.now() || row.attempts >= MAX_TRIES) {
    if (row) await db.from('confirm_codes').delete().eq('user_id', userId)
    return false
  }
  // Deleting is the check: only one request can use the code up.
  const { data: used } = await db.from('confirm_codes').delete().eq('user_id', userId).eq('code_hash', await hashOf(userId, code)).select('user_id')
  if ((used ?? []).length > 0) return true
  await db.from('confirm_codes').update({ attempts: row.attempts + 1 }).eq('user_id', userId)
  return false
}

/** The one check every secret screen uses. */
export async function checkConfirm(db: SupabaseClient, user: ConfirmUser, input: { password?: unknown; code?: unknown }): Promise<boolean> {
  if (confirmMethodOf(user) === 'password') {
    return typeof input.password === 'string' && input.password.length > 0 && !!user.email && (await passwordIsCorrect(user.email, input.password))
  }
  return typeof input.code === 'string' && (await codeIsCorrect(db, user.id, input.code.trim()))
}
