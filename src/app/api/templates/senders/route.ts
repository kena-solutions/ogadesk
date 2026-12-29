// ============================================================
// /api/templates/senders?channel=email|sms
//
//   GET → { senders: [{ value, name? }], default }   (any member)
//
// What the API's `from` can be for a channel: the verified sender or mailbox addresses (email) or the sender ID
// texts on offer (SMS). The first is what the API uses when `from` is left out.
// ============================================================

import { NextResponse } from 'next/server'

import { listFromOptions } from '@/lib/channels/email/from'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { listSmsSenders } from '@/lib/channels/sms/campaign'
import { withSms } from '@/lib/channels/sms/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const pack = (senders: { value: string; name?: string }[]) => ({ senders, default: senders[0]?.value ?? null })

export async function GET(request: Request) {
  const channel = new URL(request.url).searchParams.get('channel')
  if (channel === 'email') {
    return withEmail('viewer', async (accountId) => pack((await listFromOptions(supabaseAdmin(), accountId)).map((o) => ({ value: o.address, ...(o.name ? { name: o.name } : {}) }))), { read: true })
  }
  if (channel === 'sms') {
    return withSms('viewer', async () => pack((await listSmsSenders(supabaseAdmin())).map((s) => ({ value: s.value }))), { read: true })
  }
  return NextResponse.json({ error: 'invalid' }, { status: 400 })
}
