// /api/integrations/google/start - GET: an admin clicked "Connect with Google". Checks the plan, then redirects to
// Google's consent screen with a signed state (account + admin, 10 minutes).

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { integrationIsLive } from '@/lib/integrations/live'
import { resolveCredentials } from '@/lib/integrations/credentials'
import { publicOrigin } from '@/lib/seo'
import { assertCanAddIntegration, assertIntegrationRoom } from '@/lib/integrations/manage'
import { authUrl, signState, type GoogleKind } from '@/lib/integrations/google-oauth'
import { googleRedirectPath } from '@/lib/integrations/google-connect'
import { FeatureLockedError, PlanLimitError } from '@/lib/billing/entitlements'

export async function GET(request: Request) {
  const back = (reason: string) => {
    const dest = `/integrations/${new URL(request.url).searchParams.get('kind') === 'google_contacts' ? 'google_contacts' : 'google_calendar'}`
    return NextResponse.redirect(`${publicOrigin(request)}${dest}?google=${reason}`)
  }
  try {
    const ctx = await requireRole('admin')
    const db = supabaseAdmin()
    const kind: GoogleKind = new URL(request.url).searchParams.get('kind') === 'google_contacts' ? 'google_contacts' : 'google_calendar'
    if (!(await integrationIsLive(kind, db))) return back('not_configured')
    const reconnect = new URL(request.url).searchParams.get('reconnect') === '1'
    // Every integration counts toward the limit. Calendar is an AI tool, so it also needs the plan feature; Contacts is not.
    if (!reconnect) {
      try {
        if (kind === 'google_calendar') await assertCanAddIntegration(db, ctx.accountId)
        else await assertIntegrationRoom(db, ctx.accountId)
      } catch (e) {
        if (e instanceof PlanLimitError || e instanceof FeatureLockedError) return back('plan')
        throw e
      }
    }
    const clientId = (await resolveCredentials(db, ctx.accountId, kind)).values?.client_id
    const secret = process.env.ENCRYPTION_KEY
    if (!clientId || !secret) return back('not_configured')
    const state = await signState({ aid: ctx.accountId, uid: ctx.userId, k: kind }, secret)
    return NextResponse.redirect(authUrl(clientId, `${publicOrigin(request)}${googleRedirectPath}`, state, kind))
  } catch (err) {
    console.error('[google start]', err instanceof Error ? err.message : err)
    return back('error')
  }
}
