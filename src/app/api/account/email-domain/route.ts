// ============================================================
// /api/account/email-domain - the workspace's sending domain.
//
//   GET             → { domain }        (any member)
//   POST { domain } → add it            (admin+)
//   DELETE          → remove it         (admin+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { addEmailDomain, getEmailDomain, removeEmailDomain } from '@/lib/channels/email/domains'
import { withEmailProvider } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    return NextResponse.json({ domain: await getEmailDomain(supabaseAdmin(), ctx.accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { domain?: unknown } | null
  return withEmailProvider('admin', ({ accountId, client }) => addEmailDomain(supabaseAdmin(), client, accountId, body?.domain))
}

export async function DELETE() {
  return withEmailProvider('admin', async ({ accountId, client }) => {
    await removeEmailDomain(supabaseAdmin(), client, accountId)
    return null
  })
}
