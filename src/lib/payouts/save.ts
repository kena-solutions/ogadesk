// Turns what a partner typed into what we store. Where a provider serves their country, the bank comes from
// its list and (where it can) the account name from its lookup: neither is taken from the browser.

import type { SupabaseClient } from '@supabase/supabase-js'

import { currencyForCountry } from '@/lib/currency/supported'
import type { PayoutDetails } from './fields'
import { PayoutError } from './provider'
import { payoutBanks, payoutRoute } from './route'

export type PrepareResult = { ok: true; details: PayoutDetails | Record<string, never> } | { ok: false; status: number; error: 'bank' | 'account' | 'unavailable' | 'name' }

export async function preparePayoutDetails(db: SupabaseClient, input: PayoutDetails, now = new Date()): Promise<PrepareResult> {
  if (!input.bank_name && !input.bank_code && !input.account_number) return { ok: true, details: {} }
  const route = await payoutRoute(db, input.country ?? null)
  const details: PayoutDetails = { ...input, verified: false, updated_at: now.toISOString() }
  delete details.bank_code
  const currency = currencyForCountry(input.country ?? null)
  if (currency) details.currency = currency

  if (route) {
    try {
      const bank = (await payoutBanks(route)).find((b) => b.code === input.bank_code)
      if (!bank) return { ok: false, status: 400, error: 'bank' }
      details.bank_code = bank.code
      details.bank_type = bank.type
      details.bank_name = bank.name
      details.currency = route.support.currency
      if (route.support.verify) {
        const { accountName } = await route.provider.resolveAccount(route.ctx, { bankCode: bank.code, accountNumber: input.account_number })
        details.account_name = accountName
        details.verified = true
        details.verified_at = now.toISOString()
      }
    } catch (e) {
      if (!(e instanceof PayoutError)) throw e
      console.error('[payouts] could not verify an account:', e.message)
      // Never fall back to "unverified" silently: ask them to try again.
      return e.outcome === 'rejected' && e.status !== 401 ? { ok: false, status: 400, error: 'account' } : { ok: false, status: 503, error: 'unavailable' }
    }
  }
  if (!details.account_name) return { ok: false, status: 400, error: 'name' }
  if (!details.bank_name) return { ok: false, status: 400, error: 'bank' }
  return { ok: true, details }
}
