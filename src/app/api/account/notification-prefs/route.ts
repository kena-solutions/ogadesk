// /api/account/notification-prefs - the signed-in user's own alert choices (see lib/notifications/prefs.ts).
//   GET → { prefs }        PUT { prefs } → { prefs }
// Per person, any role. A missing entry means on.

import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { cleanPrefs } from '@/lib/notifications/prefs'

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const { data } = await supabaseAdmin().from('profiles').select('notification_prefs').eq('user_id', ctx.userId).maybeSingle()
    return NextResponse.json({ prefs: cleanPrefs(data?.notification_prefs) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as { prefs?: unknown } | null
    if (!body || typeof body.prefs !== 'object' || body.prefs === null) return NextResponse.json({ error: 'prefs is required' }, { status: 400 })
    const prefs = cleanPrefs(body.prefs)
    const { error } = await supabaseAdmin().from('profiles').update({ notification_prefs: prefs }).eq('user_id', ctx.userId)
    if (error) {
      console.error('[notification-prefs] update failed:', error.message)
      return NextResponse.json({ error: 'Could not save' }, { status: 500 })
    }
    return NextResponse.json({ prefs })
  } catch (err) {
    return toErrorResponse(err)
  }
}
