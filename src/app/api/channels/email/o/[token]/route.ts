// GET /api/channels/email/o/<token> - the 1x1 picture in a campaign email: an "open".

import { readRecipientToken } from '@/lib/campaigns/tracking'
import { looksAutomatic, recordHit } from '@/lib/channels/email/hits'
import { supabaseAdmin } from '@/lib/flows/admin-client'

// A transparent GIF.
const PIXEL = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) => c.charCodeAt(0))

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const recipientId = readRecipientToken((await params).token)
  if (recipientId) await recordHit(supabaseAdmin(), { recipientId, kind: 'open', automatic: looksAutomatic(request.headers.get('user-agent'), 'open', null) })
  return new Response(PIXEL, { headers: { 'content-type': 'image/gif', 'cache-control': 'no-store, max-age=0' } })
}
