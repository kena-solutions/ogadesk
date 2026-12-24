// /api/unsubscribe/<token> - the Unsubscribe link in a campaign. GET shows a confirm button (a mail
// scanner opening the link must not unsubscribe anyone); POST does it, which is also what a mail app's
// one-click unsubscribe sends (List-Unsubscribe-Post).

import { readUnsubscribeToken } from '@/lib/campaigns/unsubscribe'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>` +
      `<body style="font-family:Arial,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;color:#222;text-align:center"><h1 style="font-size:20px">${title}</h1>${body}</body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  )

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!readUnsubscribeToken(token)) return page('This link is not valid', '<p>It may have been copied incompletely.</p>', 404)
  const what = readUnsubscribeToken(token)!.channel === 'sms' ? 'text messages' : 'emails'
  return page('Unsubscribe', `<p>Stop getting these ${what}?</p><form method="post"><button style="padding:10px 22px;font-size:15px;cursor:pointer">Unsubscribe</button></form>`)
}

export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const read = readUnsubscribeToken((await params).token)
  if (!read) return page('This link is not valid', '<p>It may have been copied incompletely.</p>', 404)
  const db = supabaseAdmin()
  const column = read.channel === 'email' ? 'email_unsubscribed_at' : 'sms_unsubscribed_at'
  const { data: contact, error } = await db.from('contacts').update({ [column]: new Date().toISOString() }).eq('id', read.contactId).is(column, null).select('account_id').maybeSingle()
  if (error) return page('Something went wrong', '<p>Please try again.</p>', 500)
  // Count it on the campaign it came from (the contact's latest one), once.
  const account = (contact as { account_id?: string } | null)?.account_id
  if (account) {
    const { data: last } = await db.from('campaign_recipients').select('id, campaign_id').eq('contact_id', read.contactId).eq('account_id', account).not('sent_at', 'is', null).order('sent_at', { ascending: false }).limit(1).maybeSingle()
    const r = last as { id: string; campaign_id: string } | null
    if (r) await db.from('campaign_events').insert({ account_id: account, campaign_id: r.campaign_id, recipient_id: r.id, channel: read.channel, type: 'unsubscribe', event_id: `unsub:${r.id}` })
  }
  return page('You are unsubscribed', `<p>You will not get these ${read.channel === 'sms' ? 'text messages' : 'emails'} any more.</p>`)
}
