// /api/integrations/[id]/google-contacts - POST (admins) for a connected Google Contacts account:
//   { action: 'settings', push, pull, remove_on_delete, tag_ids }   what is synced and whether deletes reach Google
//   { action: 'sync' }                                              run a few sync steps now instead of waiting for the cron
//   { action: 'preview' }                                           what Disconnect could delete (counts)
//   { action: 'disconnect', delete_ogadesk_contacts, delete_google_contacts }  disconnect, optionally deleting what the sync created

import { NextResponse } from 'next/server'
import { z } from 'zod'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { integrationError, readJson } from '@/lib/integrations/http'
import { disconnectGoogleContacts, previewDisconnect } from '@/lib/google-contacts/disconnect'
import { MANUAL_BUDGET_MS, syncIntegration, type ContactsConfig, type IntegrationRow } from '@/lib/google-contacts/sync'

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('settings'), push: z.boolean(), pull: z.boolean(), remove_on_delete: z.boolean(), tag_ids: z.array(z.string().uuid()).max(50) }),
  z.object({ action: z.literal('sync') }),
  z.object({ action: z.literal('preview') }),
  z.object({ action: z.literal('disconnect'), delete_ogadesk_contacts: z.boolean(), delete_google_contacts: z.boolean() }),
])

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole('admin')
    const rl = checkRateLimit(`admin:googleContacts:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const { id } = await params
    const parsed = schema.safeParse((await readJson(request)) ?? {})
    if (!parsed.success) return NextResponse.json({ error: 'Unknown action' }, { status: 400 })

    const db = supabaseAdmin()
    const { data: row } = await db.from('integrations').select('id, account_id, config, secrets, status').eq('id', id).eq('account_id', ctx.accountId).eq('kind', 'google_contacts').maybeSingle()
    if (!row) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    const cfg = (row.config ?? {}) as ContactsConfig

    if (parsed.data.action === 'settings') {
      const { push, pull, remove_on_delete, tag_ids } = parsed.data
      // A different filter, or sending switched back on, re-checks every contact (the sync only looks at changed ones otherwise).
      const rescan = push && (!cfg.push || JSON.stringify(cfg.tag_ids ?? []) !== JSON.stringify(tag_ids))
      const next: ContactsConfig = { ...cfg, push, pull, remove_on_delete, tag_ids, ...(rescan ? { push_cursor: null, tag_cursor: null } : {}) }
      await db.from('integrations').update({ config: next }).eq('id', id)
      return NextResponse.json({ ok: true })
    }

    if (parsed.data.action === 'preview') return NextResponse.json({ ok: true, ...(await previewDisconnect(db, row as IntegrationRow)) })

    if (parsed.data.action === 'disconnect') {
      const r = await disconnectGoogleContacts(db, row as IntegrationRow & { status?: string }, { deleteOgadeskContacts: parsed.data.delete_ogadesk_contacts, deleteGoogleContacts: parsed.data.delete_google_contacts })
      return NextResponse.json(r)
    }

    if (row.status !== 'connected') return NextResponse.json({ ok: false, error: 'Reconnect Google first.' })
    const result = await syncIntegration(db, row as IntegrationRow, { budgetMs: MANUAL_BUDGET_MS })
    if ('error' in result) return NextResponse.json({ ok: false, error: result.error })
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    return integrationError(err, 'POST /api/integrations/:id/google-contacts')
  }
}
