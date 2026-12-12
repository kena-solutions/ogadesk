import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { syncCalendarBookings } from '@/lib/calendar/sync'
import { ensureWatches } from '@/lib/calendar/watch'
import { publicOrigin } from '@/lib/seo'
import { syncAllContacts } from '@/lib/google-contacts/sync'
import { syncPendingPayments } from '@/lib/paystack/requests'

/**
 * POST /api/integrations/sync/cron: look for answers to calendar invitations (accepted / declined / cancelled) and for
 * payment links that were paid. Run by the Worker's 5-minute cron; needs the shared secret in `x-cron-secret`.
 */
export async function POST(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const want = Buffer.from(expected)
  if (supplied.length !== want.length || !timingSafeEqual(supplied, want)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const db = supabaseAdmin()
  const [calendar, payments, contacts] = await Promise.allSettled([syncCalendarBookings(db), syncPendingPayments(db), syncAllContacts(db)])
  // Keep Google's push channels registered / renewed (best effort; the sync above still covers a missed push).
  await ensureWatches(db, publicOrigin(request), process.env.ENCRYPTION_KEY ?? '').catch(() => {})
  return NextResponse.json({
    calendar: calendar.status === 'fulfilled' ? calendar.value : { error: String(calendar.reason) },
    contacts: contacts.status === 'fulfilled' ? contacts.value : { error: String(contacts.reason) },
    payments: payments.status === 'fulfilled' ? payments.value : { error: String(payments.reason) },
  })
}
