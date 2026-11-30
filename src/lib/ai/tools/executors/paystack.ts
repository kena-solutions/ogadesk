// The business's OWN Paystack account (not OgaDesk's billing): create a payment link the AI can send, and check a payment.
// Uses Paystack Payment Pages (no customer email needed): https://paystack.com/pay/<slug>.

import type { SupabaseClient } from '@supabase/supabase-js'

import type { ExecContext, ToolResult } from '@/lib/integrations/context'
import { recordPaymentRequest } from '@/lib/paystack/requests'

const API = 'https://api.paystack.co'

export const PAYSTACK_TOOLS = [
  {
    name: 'create_payment_link',
    title: 'Create a payment link',
    kind: 'action' as const,
    description: 'Create a Paystack payment link for an amount and send it to the customer. Use the exact amount agreed in the conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Amount in the main currency unit (e.g. 15000 for ₦15,000).' },
        description: { type: 'string', description: 'What the payment is for, shown on the payment page.' },
        customer_email: { type: 'string', description: 'The customer\'s email. With it the link opens checkout directly with their details filled in, and the payment is tracked.' },
        customer_name: { type: 'string', description: 'The customer\'s name.' },
        customer_phone: { type: 'string', description: 'The customer\'s phone number.' },
      },
      required: ['amount', 'description'],
    },
  },
  {
    name: 'check_payment',
    title: 'Check a payment',
    kind: 'read' as const,
    description: 'Check whether a Paystack payment succeeded, using the transaction reference the customer received.',
    inputSchema: { type: 'object', properties: { reference: { type: 'string', description: 'The Paystack transaction reference.' } }, required: ['reference'] },
  },
]

async function call(key: string, path: string, init: RequestInit, f: typeof fetch) {
  const res = await f(`${API}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000) })
  const j = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: Record<string, unknown> } | null
  if (!res.ok || !j?.status) throw new Error(`Paystack: ${j?.message ?? `HTTP ${res.status}`}`)
  return j.data ?? {}
}

export async function verifyPaystackKey(key: string, f: typeof fetch = fetch): Promise<void> {
  await call(key, '/balance', { method: 'GET' }, f)
}

export interface PaystackTransaction {
  status: 'success' | 'failed' | 'abandoned' | 'reversed' | 'pending' | 'ongoing' | 'queued' | string
  amount: number
  currency: string
  paidAt: string | null
  channel: string | null
  gatewayResponse: string | null
  reference: string | null
}

/** One transaction by reference (amount in the main currency unit). */
export async function verifyPaystackTransaction(key: string, reference: string, f: typeof fetch = fetch): Promise<PaystackTransaction> {
  const d = await call(key, `/transaction/verify/${encodeURIComponent(reference)}`, { method: 'GET' }, f)
  return {
    status: String(d.status ?? ''), amount: Number(d.amount ?? 0) / 100, currency: String(d.currency ?? ''), paidAt: typeof d.paid_at === 'string' ? d.paid_at : null,
    channel: typeof d.channel === 'string' ? d.channel : null, gatewayResponse: typeof d.gateway_response === 'string' ? d.gateway_response : null, reference: typeof d.reference === 'string' ? d.reference : null,
  }
}

export async function runPaystackTool(
  key: string,
  config: { currency?: string; business_name?: string },
  tool: string,
  args: Record<string, unknown>,
  f: typeof fetch = fetch,
  rec?: { db: SupabaseClient; integrationId: string; ctx: ExecContext },
): Promise<ToolResult> {
  if (tool === 'create_payment_link') {
    const amount = Number(args.amount)
    if (!(amount > 0) || amount > 100_000_000) return { text: 'The amount must be a positive number.', isError: true }
    const description = String(args.description ?? '').slice(0, 200) || 'Payment'
    const email = typeof args.customer_email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.customer_email.trim()) ? args.customer_email.trim() : null
    const name = typeof args.customer_name === 'string' ? args.customer_name.trim().slice(0, 120) : ''
    const phone = typeof args.customer_phone === 'string' ? args.customer_phone.trim().slice(0, 40) : ''
    const generic = args.generic === true || args.generic === 'true'
    const currency = config.currency ?? 'NGN'
    if (email && !generic) {
      // A transaction (not a payment page): checkout opens straight away with the email and amount filled in, and has a
      // reference we can look up later to see whether it was paid.
      const reference = `ogd_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`
      const fields = [
        name ? { display_name: 'Customer', variable_name: 'customer_name', value: name } : null,
        phone ? { display_name: 'Phone', variable_name: 'customer_phone', value: phone } : null,
        { display_name: 'For', variable_name: 'description', value: description },
      ].filter(Boolean)
      const init = await call(key, '/transaction/initialize', {
        method: 'POST',
        body: JSON.stringify({ email, amount: Math.round(amount * 100), currency, reference, metadata: { source: 'ogadesk', custom_fields: fields, ...(rec?.ctx.conversationId ? { conversation_id: rec.ctx.conversationId } : {}) } }),
      }, f)
      const url = String(init.authorization_url ?? '')
      if (!url) return { text: 'Paystack did not return a checkout link.', isError: true }
      const data = { kind: 'payment' as const, link: url, reference: String(init.reference ?? reference), amount, currency, description }
      if (rec) await recordPaymentRequest(rec.db, rec.integrationId, rec.ctx, data, { name: name || null, phone: phone || null, email })
      return { text: JSON.stringify({ link: url, reference: data.reference, amount, currency, description }), isError: false, data }
    }
    const d = await call(key, '/page', {
      method: 'POST',
      body: JSON.stringify({ name: `${config.business_name ? `${config.business_name}: ` : ''}${description}`.slice(0, 100), amount: Math.round(amount * 100), description, ...(config.currency ? { currency: config.currency } : {}) }),
    }, f)
    const slug = String(d.slug ?? '')
    if (!slug) return { text: 'Paystack did not return a link.', isError: true }
    const link = `https://paystack.com/pay/${slug}`
    return { text: JSON.stringify({ link, amount, currency, description }), isError: false, data: { kind: 'payment', link, reference: null, amount, currency, description } }
  }
  if (tool === 'check_payment') {
    const ref = String(args.reference ?? '').trim()
    if (!/^[A-Za-z0-9_.=-]{4,100}$/.test(ref)) return { text: 'That does not look like a payment reference.', isError: true }
    const d = await call(key, `/transaction/verify/${encodeURIComponent(ref)}`, { method: 'GET' }, f)
    return { text: JSON.stringify({ status: d.status, amount: Number(d.amount ?? 0) / 100, currency: d.currency, paid_at: d.paid_at ?? null }), isError: false }
  }
  return { text: `Unknown Paystack tool ${tool}.`, isError: true }
}
