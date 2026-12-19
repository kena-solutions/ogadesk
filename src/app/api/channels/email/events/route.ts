// POST /api/channels/email/events - PostShiba's delivery reports. Public, but nothing happens
// without the endpoint's signature.

import { NextResponse } from 'next/server'

import { applyDeliveryEvents, parseDeliveryEvents } from '@/lib/channels/email/events'
import { verifySignature } from '@/lib/channels/email/inbound'
import { platformPostShiba } from '@/lib/channels/email/postshiba'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'

const MAX_BODY = 2 * 1024 * 1024

export async function POST(request: Request) {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return NextResponse.json({ error: 'too_large' }, { status: 413 })
  const db = supabaseAdmin()
  const { data } = await db.from('email_event_endpoint').select('secret').eq('id', 1).maybeSingle()
  const secret = (data as { secret?: string | null } | null)?.secret
  if (!secret) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  const body = await request.text()
  if (body.length > MAX_BODY) return NextResponse.json({ error: 'too_large' }, { status: 413 })
  const signed = await verifySignature({
    secret: decrypt(secret),
    timestamp: request.headers.get('x-capsule-timestamp'),
    signature: request.headers.get('x-capsule-signature'),
    body,
  })
  if (!signed) return NextResponse.json({ error: 'bad_signature' }, { status: 401 })

  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch {
    return NextResponse.json({ error: 'bad_json' }, { status: 400 })
  }
  await applyDeliveryEvents(db, parseDeliveryEvents(payload), await platformPostShiba(db))
  return new Response(null, { status: 204 })
}
