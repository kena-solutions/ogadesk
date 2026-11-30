// POST /api/integrations/paystack/webhook/[token] - Paystack tells us a payment happened. The workspace pastes this URL in
// its own Paystack dashboard (Settings → API keys & webhooks). `token` finds the integration; the body is trusted only after
// its HMAC-SHA512 signature (the workspace's secret key) checks out, and even then we re-verify the reference with Paystack
// instead of believing the amount in the body. Unknown references are ignored (Paystack also sends events for sales we did not start).

import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { verifyPaystackTransaction } from '@/lib/ai/tools/executors/paystack'
import { findPaymentRow, markPaymentResult, verdictOf } from '@/lib/paystack/requests'
import { decrypt } from '@/lib/whatsapp/encryption'

async function hmacSha512Hex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(token)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const raw = await request.text()
  const db = supabaseAdmin()
  const { data: integ } = await db.from('integrations').select('id, account_id, status, secrets').eq('kind', 'paystack').filter('config->>webhook_token', 'eq', token).maybeSingle()
  if (!integ || !integ.secrets) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  let secretKey: string | undefined
  try {
    secretKey = (JSON.parse(decrypt(integ.secrets as string)) as { secret_key?: string }).secret_key
  } catch {
    secretKey = undefined
  }
  const sig = (request.headers.get('x-paystack-signature') ?? '').toLowerCase()
  if (!secretKey || !sig || !safeEqual(await hmacSha512Hex(secretKey, raw), sig)) return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })

  let event: { event?: string; data?: { reference?: string } }
  try {
    event = JSON.parse(raw)
  } catch {
    return NextResponse.json({ ok: true })
  }
  const reference = event.data?.reference
  if (event.event !== 'charge.success' || !reference) return NextResponse.json({ ok: true })
  const row = await findPaymentRow(db, integ.account_id as string, integ.id as string, reference)
  if (!row) return NextResponse.json({ ok: true })
  try {
    const t = await verifyPaystackTransaction(secretKey, reference)
    const verdict = verdictOf(t)
    if (verdict !== 'pending') await markPaymentResult(db, row, verdict, t)
  } catch (e) {
    // Paystack retries a non-2xx; the 5-minute poll is the backstop either way.
    console.error('[paystack webhook] verify failed:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'verify failed' }, { status: 502 })
  }
  return NextResponse.json({ ok: true })
}
