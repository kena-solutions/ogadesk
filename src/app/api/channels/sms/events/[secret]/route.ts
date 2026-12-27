// POST /api/channels/sms/events/<secret> - Africa's Talking delivery reports. The secret in the address is the
// only proof (reports are not signed), and a report only ever changes the recipient whose message id it names.

import { timingSafeEqual } from 'node:crypto'

import { NextResponse } from 'next/server'

import { applySmsReport, logSmsReport, readReport } from '@/lib/channels/sms/reports'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { metaValue } from '@/lib/platform-config'

const MAX_BODY = 64 * 1024

function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export async function POST(request: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params
  const db = supabaseAdmin()
  const expected = await metaValue('AT_CALLBACK_SECRET', db).catch(() => undefined)
  if (!expected || !same(secret, expected)) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  const text = await request.text()
  if (text.length > MAX_BODY) return NextResponse.json({ error: 'too_large' }, { status: 413 })
  let fields: Record<string, unknown> = {}
  try {
    fields = (request.headers.get('content-type') ?? '').includes('json') ? (JSON.parse(text) as Record<string, unknown>) : Object.fromEntries(new URLSearchParams(text))
  } catch {
    return NextResponse.json({ error: 'bad_body' }, { status: 400 })
  }
  const report = readReport(fields)
  await logSmsReport(db, report)
  if (report) await applySmsReport(db, report).catch((err) => console.error('[sms report]', err instanceof Error ? err.message : err))
  // Always 200 for a valid address: a report we cannot match must not be sent again and again.
  return new Response(null, { status: 200 })
}
