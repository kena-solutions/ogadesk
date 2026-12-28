// /api/reports/unsubscribe/<token> - the link in a performance email. GET shows a confirm button (a mail scanner
// opening the link must not unsubscribe anyone); POST does it, which is also what a mail app's one-click sends.

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { cleanPrefs } from '@/lib/notifications/prefs'
import { readReportToken } from '@/lib/reports/unsubscribe'

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>` +
      `<body style="font-family:Arial,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;color:#222;text-align:center"><h1 style="font-size:20px">${title}</h1>${body}</body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  )

const invalid = () => page('This link is not valid', '<p>It may have been copied incompletely.</p>', 404)

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!readReportToken((await params).token)) return invalid()
  return page('Unsubscribe', '<p>Stop getting weekly and monthly performance emails?</p><form method="post"><button style="padding:10px 22px;font-size:15px;cursor:pointer">Unsubscribe</button></form>')
}

export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const userId = readReportToken((await params).token)
  if (!userId) return invalid()
  const db = supabaseAdmin()
  const { data, error } = await db.from('profiles').select('notification_prefs').eq('user_id', userId).maybeSingle()
  if (error) return page('Something went wrong', '<p>Please try again.</p>', 500)
  const prefs = cleanPrefs((data as { notification_prefs?: unknown } | null)?.notification_prefs)
  const saved = await db.from('profiles').update({ notification_prefs: { ...prefs, performance_report: { email: false } } }).eq('user_id', userId)
  if (saved.error) return page('Something went wrong', '<p>Please try again.</p>', 500)
  return page('You are unsubscribed', '<p>You will not get performance emails any more. You can turn them back on in your notification settings.</p>')
}
