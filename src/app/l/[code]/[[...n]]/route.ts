// GET /l/<code> or /l/<code>/<n> - the short tracked link in a campaign text.

import { readShortCode } from '@/lib/campaigns/short-codes'
import { followSmsLink } from '@/lib/campaigns/sms-click'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET(request: Request, { params }: { params: Promise<{ code: string; n?: string[] }> }) {
  const { code, n = [] } = await params
  const index = n.length === 0 ? 0 : n.length === 1 && /^\d{1,4}$/.test(n[0]!) ? Number(n[0]) : -1
  return followSmsLink(request, await readShortCode(supabaseAdmin(), 'link', code), index)
}
