// GET /api/s/<token>/<n> - a tracked link in a text sent before short links.

import { followSmsLink } from '@/lib/campaigns/sms-click'
import { readSmsLinkToken } from '@/lib/campaigns/tracking'

export async function GET(request: Request, { params }: { params: Promise<{ token: string; n: string }> }) {
  const { token, n } = await params
  return followSmsLink(request, readSmsLinkToken(token), /^\d{1,4}$/.test(n) ? Number(n) : -1)
}
