import type { SupabaseClient } from '@supabase/supabase-js'

import { getRoute, priceFor } from '@/lib/payments/checkout'
import type { CustomerPaymentContext } from '@/lib/payments/customer'

export const CREDIT_PACKS = [1000, 5000, 10000, 50000] as const
/** SMS credits are one per message part, so the packs are smaller. */
export const SMS_CREDIT_PACKS = [200, 1000, 5000, 20000] as const
/** One-off ways to pay: a card subscription would renew. */
export const CREDIT_METHODS = ['checkout_link', 'bank_transfer'] as const
export type CreditMethod = (typeof CREDIT_METHODS)[number]

export interface CreditPack {
  credits: number
  methods: { method: CreditMethod; amount: number; currency: string }[]
}

/** Plan emails used today and this month (UTC, like the database counter), and the bought balance. */
export async function emailUsage(db: SupabaseClient, accountId: string, now = new Date()): Promise<{ today: number; month: number; balance: number }> {
  const day = now.toISOString().slice(0, 10)
  const [{ data: rows }, { data: credits }] = await Promise.all([
    db.from('email_usage').select('day, sent').eq('account_id', accountId).gte('day', `${day.slice(0, 7)}-01`),
    db.from('email_credits').select('balance').eq('account_id', accountId).maybeSingle(),
  ])
  const used = (rows ?? []) as { day: string; sent: number }[]
  return {
    today: used.find((r) => r.day === day)?.sent ?? 0,
    month: used.reduce((n, r) => n + r.sent, 0),
    balance: (credits as { balance?: number } | null)?.balance ?? 0,
  }
}

/** Each pack with what it costs by every way this customer can pay; empty while payments are off. */
export async function creditOptions(db: SupabaseClient, pc: CustomerPaymentContext, kind: 'email' | 'sms' = 'email'): Promise<CreditPack[]> {
  if (pc.mode === 'off') return []
  const mode = pc.mode
  const routes = await Promise.all(CREDIT_METHODS.map(async (method) => {
    const inst = (await getRoute(db, pc.country, pc.currency, method, mode)).find((r) => !r.reason && r.chargeCurrency)
    if (!inst) return null
    const { data } = await db.rpc('payment_instance_public', { p_id: inst.id })
    return { method, inst, config: (data as { config?: Record<string, unknown> } | null)?.config ?? {} }
  }))
  const packs = await Promise.all((kind === 'sms' ? SMS_CREDIT_PACKS : CREDIT_PACKS).map(async (credits): Promise<CreditPack> => {
    const methods = await Promise.all(routes.map(async (route) => {
      if (!route) return null
      const priced = await priceFor(db, { id: kind === 'sms' ? 'sms_credits' : 'email_credits' }, { accountId: '', interval: 'monthly', ...(kind === 'sms' ? { smsCredits: credits } : { emailCredits: credits }) }, route.inst, route.config)
      return 'error' in priced ? null : { method: route.method, amount: priced.breakdown.total, currency: priced.breakdown.currency }
    }))
    return { credits, methods: methods.filter((m) => m !== null) }
  }))
  return packs.filter((p) => p.methods.length > 0)
}
