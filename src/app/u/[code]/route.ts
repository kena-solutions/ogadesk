// /u/<code> - the short Stop link in a campaign text.

import { readShortCode } from '@/lib/campaigns/short-codes'
import { doUnsubscribe, showUnsubscribe } from '@/lib/campaigns/unsubscribe-page'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Context = { params: Promise<{ code: string }> }

async function read(code: string) {
  const contactId = await readShortCode(supabaseAdmin(), 'stop', code)
  return contactId ? ({ contactId, channel: 'sms' } as const) : null
}

export async function GET(_request: Request, { params }: Context) {
  return showUnsubscribe(await read((await params).code))
}

export async function POST(_request: Request, { params }: Context) {
  return doUnsubscribe(await read((await params).code))
}
