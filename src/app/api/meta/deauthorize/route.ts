import { NextResponse } from 'next/server'
import { metaValue, splitList } from '@/lib/platform-config'
import { parseSignedRequest } from '@/lib/meta/signed-request'
import { recordDeletionRequest } from '@/lib/meta/deletion-requests'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { flagMetaAdsDeauthorized } from '@/lib/ads/revoke'

/**
 * Meta "Deauthorize Callback URL" - called when someone removes the app
 * from their Facebook settings. Verified, logged, acknowledged.
 *
 *   https://<your-domain>/api/meta/deauthorize
 *
 * Meta Ads connections made by that person are marked "reconnect needed".
 * WhatsApp connections are managed by the workspace owner in Settings → WhatsApp.
 */
export async function POST(request: Request) {
  let signedRequest: string | null = null
  try {
    const form = await request.formData()
    const v = form.get('signed_request')
    signedRequest = typeof v === 'string' ? v : null
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const payload = parseSignedRequest(signedRequest, splitList(await metaValue('META_APP_SECRET')))
  if (!payload) return NextResponse.json({ error: 'Invalid signed_request' }, { status: 400 })

  try {
    await recordDeletionRequest({
      source: 'meta_deauthorize',
      metaUserId: typeof payload.user_id === 'string' ? payload.user_id : undefined,
    })
  } catch (err) {
    console.error('[meta/deauthorize] failed to log:', err)
  }
  try {
    if (typeof payload.user_id === 'string') await flagMetaAdsDeauthorized(supabaseAdmin(), payload.user_id)
  } catch (err) {
    console.error('[meta/deauthorize] failed to flag ads connections:', err)
  }
  return NextResponse.json({ ok: true })
}
