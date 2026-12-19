// GET /api/account/email-domain/dns?id= - where a saved domain's DNS is managed: { zone, host: { name, url } | null }.

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { EmailDomainError, getEmailDomain, rowId } from '@/lib/channels/email/domains'
import { lookupZone } from '@/lib/channels/email/zone'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    // Only ever looks up one of the workspace's own saved domains, never a name from the request.
    const saved = await getEmailDomain(supabaseAdmin(), ctx.accountId, rowId(new URL(request.url).searchParams.get('id')))
    return NextResponse.json(await lookupZone(saved.domain))
  } catch (err) {
    if (err instanceof EmailDomainError) return NextResponse.json({ error: err.code }, { status: err.status })
    return toErrorResponse(err)
  }
}
