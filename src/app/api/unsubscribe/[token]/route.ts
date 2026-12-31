// /api/unsubscribe/<token> - the Unsubscribe link in a campaign email, and in texts sent before short links. A mail
// app's one-click unsubscribe POSTs here too (List-Unsubscribe-Post).

import { readUnsubscribeToken } from '@/lib/campaigns/unsubscribe'
import { doUnsubscribe, showUnsubscribe } from '@/lib/campaigns/unsubscribe-page'

type Context = { params: Promise<{ token: string }> }

export async function GET(_request: Request, { params }: Context) {
  return showUnsubscribe(readUnsubscribeToken((await params).token))
}

export async function POST(_request: Request, { params }: Context) {
  return doUnsubscribe(readUnsubscribeToken((await params).token))
}
