// POST /api/channels/email/inbound/:mailboxId - PostShiba's webhook for one mailbox. Public, but
// nothing happens without that mailbox's own signature.

import { after, NextResponse } from 'next/server'

import { forwardInbound } from '@/lib/channels/email/forward'
import { parseInboundEmail, verifySignature } from '@/lib/channels/email/inbound'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { answerEmailWithAi } from '@/lib/inbound/email-ai'
import { runEmailAutomations } from '@/lib/inbound/email-automations'
import { storeInboundEmail } from '@/lib/inbound/email'
import { decrypt } from '@/lib/whatsapp/encryption'

const MAX_BODY = 8 * 1024 * 1024

export async function POST(request: Request, { params }: { params: Promise<{ mailboxId: string }> }) {
  const { mailboxId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(mailboxId)) return NextResponse.json({ error: 'not_found' }, { status: 404 })
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return NextResponse.json({ error: 'too_large' }, { status: 413 })

  const db = supabaseAdmin()
  const { data } = await db.from('email_mailboxes').select('account_id, webhook_secret, postshiba_inbox_id').eq('id', mailboxId).maybeSingle()
  const mailbox = data as { account_id: string; webhook_secret: string | null; postshiba_inbox_id: string | null } | null
  if (!mailbox?.webhook_secret) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  const body = await request.text()
  if (body.length > MAX_BODY) return NextResponse.json({ error: 'too_large' }, { status: 413 })
  const signed = await verifySignature({
    secret: decrypt(mailbox.webhook_secret),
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
  const email = parseInboundEmail(payload)
  if (!email) {
    // Field names only, never content: enough to fix the reader if PostShiba's shape differs.
    console.error('[email] unreadable inbound payload, fields:', Object.keys((payload ?? {}) as object).join(','))
    return NextResponse.json({ error: 'unreadable' }, { status: 422 })
  }
  const ref = { id: mailboxId, accountId: mailbox.account_id }
  const stored = await storeInboundEmail(db, ref, email)
  if (stored.status === 'stored') {
    // The mail is safe in the Inbox by now. Copies, automations and the AI's answer run after the reply to PostShiba,
    // and a failure in either is logged, never a failed webhook.
    after(async () => {
      await forwardInbound(db, ref, email).catch((e) => console.error('[email] forward failed:', e instanceof Error ? e.message : e))
      // Before the AI, which stays quiet when an automation has already replied.
      await runEmailAutomations(db, mailbox.account_id, email, stored)
      await answerEmailWithAi(db, mailbox.account_id, email, stored)
    })
  }
  return new Response(null, { status: 204 })
}
