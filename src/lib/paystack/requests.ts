// Payment links we created for a workspace's own Paystack account: each is a row in the workspace's Payments custom
// table (the reference is the row's label). When one is paid (found by the 5-minute poll or by the Paystack webhook) we
// mark it, update the contact and leave a line in the conversation. `markPaymentResult` is a compare-and-swap on the
// row's status, so whichever path gets there first wins and the other does nothing: a payment is never counted twice.

import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt } from '@/lib/whatsapp/encryption'
import { PAYMENTS_PACK } from '@/lib/field-packs/payments'
import { addEventLine, contactBrief, contactOfConversation, setContactFields } from '@/lib/integrations/activity'
import type { ExecContext, PaymentData } from '@/lib/integrations/context'
import { findRow, insertRow, listActive, listWhere, num, patchRow, str, type SystemRow } from '@/lib/integrations/records'
import { verifyPaystackTransaction, type PaystackTransaction } from '@/lib/ai/tools/executors/paystack'

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'abandoned'
export const STATUS_LABEL: Record<PaymentStatus, string> = { pending: 'Pending', paid: 'Paid', failed: 'Failed', abandoned: 'Abandoned' }

/** A Payments row, read back. */
export interface PaymentRow {
  id: string
  account_id: string
  integration_id: string
  conversation_id: string | null
  contact_id: string | null
  reference: string
  amount: number
  currency: string
  description: string | null
  status: PaymentStatus
  created_at: string
  checked_at: string | null
}

/** Null when a customer emptied a bookkeeping column; such a row is skipped, never guessed at. */
export function paymentOf(row: SystemRow): PaymentRow | null {
  const d = row.data
  const integrationId = str(d.integration_id)
  const reference = str(row.label) ?? str(d.reference)
  if (!integrationId || !reference) return null
  const label = str(d.status) ?? STATUS_LABEL.pending
  const status = (Object.keys(STATUS_LABEL) as PaymentStatus[]).find((k) => STATUS_LABEL[k] === label) ?? 'pending'
  return {
    id: row.id,
    account_id: row.account_id,
    integration_id: integrationId,
    conversation_id: str(d.conversation_id),
    contact_id: str(d.contact_id),
    reference,
    amount: num(d.amount),
    currency: str(d.currency) ?? 'NGN',
    description: str(d.description),
    status,
    created_at: row.created_at,
    checked_at: str(d.last_checked_at),
  }
}

export function paymentValues(r: { reference: string; description: string | null; amount: number; currency: string; checkout_url: string | null; source: 'ai' | 'staff' }, who: { name: string | null; phone: string | null }, status: PaymentStatus) {
  return {
    reference: r.reference, contact_name: who.name, contact_phone: who.phone, description: r.description, amount: r.amount, currency: r.currency, status: STATUS_LABEL[status],
    checkout_url: r.checkout_url, created_by: r.source === 'ai' ? 'AI assistant' : 'Teammate',
  }
}

export async function recordPaymentRequest(db: SupabaseClient, integrationId: string, ctx: ExecContext, d: PaymentData, who: { name: string | null; phone: string | null; email: string | null }): Promise<void> {
  try {
    if (!d.reference) return
    const contactId = ctx.contactId ?? (await contactOfConversation(db, ctx.conversationId))
    const brief = await contactBrief(db, contactId)
    const row = await insertRow(
      db,
      ctx.accountId,
      PAYMENTS_PACK,
      'payments',
      {
        ...paymentValues({ reference: d.reference, description: d.description, amount: d.amount, currency: d.currency, checkout_url: d.link, source: ctx.source }, { name: brief.name ?? who.name, phone: brief.phone ?? who.phone }, 'pending'),
        integration_id: integrationId,
        conversation_id: ctx.conversationId ?? null,
        contact_id: contactId,
      },
      { label: d.reference },
    )
    if (!row) console.error('[paystack] could not store the payment in the Payments table')
    await setContactFields(db, ctx.accountId, contactId, { last_payment_status: STATUS_LABEL.pending })
  } catch (e) {
    console.error('[paystack] recordPaymentRequest failed:', e instanceof Error ? e.message : e)
  }
}

/** Map a Paystack transaction status to ours; 'pending' means keep waiting. */
export function verdictOf(t: Pick<PaystackTransaction, 'status'>): PaymentStatus {
  if (t.status === 'success') return 'paid'
  if (t.status === 'failed' || t.status === 'reversed') return 'failed'
  return 'pending'
}

/**
 * Move a pending payment to its final state. Only the caller that actually flips Pending -> final runs the side
 * effects (compare-and-swap on the status), so polling and the webhook can race safely. True when this call won.
 */
export async function markPaymentResult(db: SupabaseClient, row: PaymentRow, status: PaymentStatus, t: Pick<PaystackTransaction, 'paidAt' | 'channel' | 'gatewayResponse'>): Promise<boolean> {
  if (status === 'pending' || row.status !== 'pending') return false
  const stamp = new Date().toISOString()
  const won = await patchRow(
    db,
    row.account_id,
    'payments',
    row.id,
    { status: STATUS_LABEL[status], paid_at: status === 'paid' ? (t.paidAt ?? stamp) : null, channel: t.channel, gateway_response: t.gatewayResponse?.slice(0, 300) ?? null, last_checked_at: stamp },
    { onlyIfStatus: STATUS_LABEL.pending },
  )
  if (!won) return false
  try {
    if (status === 'paid') {
      const paid = row.contact_id ? await listWhere(db, row.account_id, 'payments', { contact_id: row.contact_id, status: STATUS_LABEL.paid }) : []
      const total = paid.reduce((sum, p) => sum + num(p.data.amount), 0)
      await setContactFields(db, row.account_id, row.contact_id, { total_paid: total, last_payment_at: t.paidAt ?? stamp, last_payment_status: STATUS_LABEL.paid })
      await addEventLine(db, row.conversation_id, 'payment_received', { amount: row.amount, currency: row.currency, reference: row.reference })
    } else {
      await setContactFields(db, row.account_id, row.contact_id, { last_payment_status: STATUS_LABEL[status] })
      await addEventLine(db, row.conversation_id, 'payment_failed', { amount: row.amount, currency: row.currency, reference: row.reference })
    }
  } catch (e) {
    console.error('[paystack] markPaymentResult side effects failed:', e instanceof Error ? e.message : e)
  }
  return true
}

function secretKeyOf(secrets: string | null): string | null {
  if (!secrets) return null
  try {
    const v = JSON.parse(decrypt(secrets)) as { secret_key?: string }
    return v.secret_key ?? null
  } catch {
    return null
  }
}

const HOUR = 3_600_000
/** How long to wait between checks of a still-pending payment, by its age: quick at first, then sparser. */
export function pollEveryMs(ageMs: number): number {
  if (ageMs < HOUR) return 0
  if (ageMs < 24 * HOUR) return 30 * 60_000
  return 3 * HOUR
}
export const GIVE_UP_AFTER_MS = 7 * 24 * HOUR

/** Cron: check pending payment links with Paystack. Capped per run. */
export async function syncPendingPayments(db: SupabaseClient, opts: { now?: number; limit?: number; fetch?: typeof fetch } = {}): Promise<{ checked: number; paid: number; failed: number; expired: number }> {
  const now = opts.now ?? Date.now()
  const stamp = new Date(now).toISOString()
  const out = { checked: 0, paid: 0, failed: 0, expired: 0 }
  const keys = new Map<string, string | null>()
  for (const raw of await listActive(db, 'payments', [STATUS_LABEL.pending], opts.limit ?? 40)) {
    const row = paymentOf(raw)
    if (!row) {
      console.warn('[paystack] skipping a payment row with missing bookkeeping columns:', raw.id)
      continue
    }
    const age = now - new Date(row.created_at).getTime()
    if (age > GIVE_UP_AFTER_MS) {
      if (await markPaymentResult(db, row, 'abandoned', { paidAt: null, channel: null, gatewayResponse: 'No payment within 7 days' })) out.expired += 1
      continue
    }
    if (row.checked_at && now - new Date(row.checked_at).getTime() < pollEveryMs(age)) continue
    if (!keys.has(row.integration_id)) {
      const { data: integ } = await db.from('integrations').select('secrets, status').eq('id', row.integration_id).maybeSingle()
      keys.set(row.integration_id, integ && integ.status === 'connected' ? secretKeyOf(integ.secrets as string | null) : null)
    }
    const key = keys.get(row.integration_id)
    if (!key) continue
    try {
      const t = await verifyPaystackTransaction(key, row.reference, opts.fetch)
      out.checked += 1
      const verdict = verdictOf(t)
      if (verdict === 'pending') {
        await patchRow(db, row.account_id, 'payments', row.id, { last_checked_at: stamp })
        continue
      }
      if (await markPaymentResult(db, row, verdict, t)) out[verdict === 'paid' ? 'paid' : 'failed'] += 1
    } catch (e) {
      console.error('[paystack] verify failed:', e instanceof Error ? e.message : e)
      await patchRow(db, row.account_id, 'payments', row.id, { last_checked_at: stamp })
    }
  }
  return out
}

/** The payment for a reference in this workspace, provided it was created through this integration. */
export async function findPaymentRow(db: SupabaseClient, accountId: string, integrationId: string, reference: string): Promise<PaymentRow | null> {
  const raw = await findRow(db, accountId, 'payments', { label: reference })
  const row = raw ? paymentOf(raw) : null
  return row && row.integration_id === integrationId ? row : null
}
