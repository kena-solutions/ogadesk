// GET /api/account/email-domain/dns - where the saved domain's DNS is managed: { zone, host: { name, url } | null }.

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { getEmailDomain } from '@/lib/channels/email/domains'
import { lookupZone } from '@/lib/channels/email/zone'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    // Only ever looks up the workspace's own saved domain, never a name from the request.
    const saved = await getEmailDomain(supabaseAdmin(), ctx.accountId)
    if (!saved) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    return NextResponse.json(await lookupZone(saved.domain))
  } catch (err) {
    return toErrorResponse(err)
  }
}
