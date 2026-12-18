import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * When an admin chooses "block until they pay" for the end of a free trial, the workspace is locked until a payment
 * lifts it (migration 174). `public.account_paywall_gate(account)` answers; this wraps it with a short cache.
 *
 * Fails OPEN on any error (function missing during a rollout, database hiccup): a problem here must never lock
 * customers out. Nothing is ever deleted; billing stays reachable so they can pay.
 */
export interface PaywallState {
  locked: boolean
  message: string | null
}

export const PAYWALL_TTL_MS = 30_000

export class TrialExpiredError extends Error {
  readonly status = 402 as const
  readonly code = 'trial_expired' as const
  constructor(message: string) {
    super(message)
    this.name = 'TrialExpiredError'
  }
}

const OPEN: PaywallState = { locked: false, message: null }
const cache = new Map<string, { state: PaywallState; expiresAt: number }>()

export function invalidatePaywall(accountId?: string): void {
  if (accountId) cache.delete(accountId)
  else cache.clear()
}

export async function checkAccountPaywall(db: SupabaseClient, accountId: string, now: () => number = Date.now): Promise<PaywallState> {
  const hit = cache.get(accountId)
  if (hit && hit.expiresAt > now()) return hit.state
  try {
    const { data, error } = await db.rpc('account_paywall_gate', { p_account: accountId })
    if (error || !data || typeof data !== 'object') return OPEN
    const raw = data as { locked?: unknown; message?: unknown }
    const state: PaywallState =
      raw.locked === true
        ? { locked: true, message: typeof raw.message === 'string' && raw.message ? raw.message : 'Your free trial has ended. Choose a plan to continue.' }
        : OPEN
    cache.set(accountId, { state, expiresAt: now() + PAYWALL_TTL_MS })
    return state
  } catch {
    return OPEN
  }
}

/** Throws TrialExpiredError (402) when the workspace is locked until payment; resolves silently otherwise and on any error. */
export async function assertAccountNotPaywalled(db: SupabaseClient, accountId: string): Promise<void> {
  const s = await checkAccountPaywall(db, accountId)
  if (s.locked) throw new TrialExpiredError(s.message ?? 'Your free trial has ended. Choose a plan to continue.')
}
