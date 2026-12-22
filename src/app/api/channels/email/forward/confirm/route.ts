// GET  /api/channels/email/forward/confirm?token= - a page with one button (opening the link must not
//                                                    use it up: mail scanners open links).
// POST (same URL, form)                           - turns forwarding on. Public: the token is the proof.

import { forwardTokenIsLive, confirmForward } from '@/lib/channels/email/forward'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>` +
      `<body style="font:16px system-ui,sans-serif;max-width:28rem;margin:15vh auto;padding:0 1rem;text-align:center"><h1 style="font-size:1.25rem">${title}</h1><p style="color:#555">${body}</p>` +
      `</body>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } },
  )

const tokenOf = (request: Request) => new URL(request.url).searchParams.get('token') ?? ''
const tooMany = (request: Request) => !checkRateLimit(`email-forward-confirm:${getClientIp(request)}`, { limit: 20, windowMs: 60_000 }).success

export async function GET(request: Request) {
  if (tooMany(request)) return page('Too many tries', 'Please wait a minute and open the link again.', 429)
  const token = tokenOf(request)
  if (!(await forwardTokenIsLive(supabaseAdmin(), token))) return page('This link no longer works', 'It was already used or it expired. Ask for a new one in your OgaDesk settings.', 404)
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Confirm forwarding</title>` +
      `<body style="font:16px system-ui,sans-serif;max-width:28rem;margin:15vh auto;padding:0 1rem;text-align:center"><h1 style="font-size:1.25rem">Start forwarding to this address?</h1>` +
      `<p style="color:#555">Copies of the emails a mailbox receives will be sent here.</p>` +
      `<form method="post" action="/api/channels/email/forward/confirm?token=${token}"><button style="font:inherit;padding:.6rem 1.2rem;border-radius:.5rem;border:0;background:#111;color:#fff;cursor:pointer">Yes, forward</button></form></body>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } },
  )
}

export async function POST(request: Request) {
  if (tooMany(request)) return page('Too many tries', 'Please wait a minute and try again.', 429)
  if (!(await confirmForward(supabaseAdmin(), tokenOf(request)))) return page('This link no longer works', 'It was already used or it expired. Ask for a new one in your OgaDesk settings.', 404)
  return page('Forwarding is on', 'Copies of the mailbox’s email will now arrive here. You can close this page.')
}
