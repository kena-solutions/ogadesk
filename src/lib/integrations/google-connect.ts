import type { SupabaseClient } from '@supabase/supabase-js'

import { CALENDAR_DEFAULTS, CALENDAR_TOOLS } from '@/lib/ai/tools/executors/google-calendar'
import { APPOINTMENTS_PACK } from '@/lib/field-packs/appointments'
import { ensureSystemTable } from './records'
import { sealSecrets, insertTools } from './manage'

// Saves a Google Calendar connection after the OAuth callback. Reconnecting the same Google account updates the
// existing integration (new refresh token, status back to connected) instead of adding a second one.

export const googleRedirectPath = '/api/integrations/google/callback'

export function calendarToolRows() {
  return CALENDAR_TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, input_schema: t.inputSchema, kind: t.kind, source: 'builtin' as const, config: {} }))
}

/** A Google Contacts connection: no AI tools or tables, just the sync settings (sending and receiving on, deletes kept). */
export async function saveGoogleContactsConnection(
  db: SupabaseClient,
  args: { accountId: string; userId: string; email: string | null; refreshToken: string },
): Promise<{ id: string; reconnected: boolean }> {
  const sealed = sealSecrets({ refresh_token: args.refreshToken })
  if (args.email) {
    const { data: existing } = await db.from('integrations').select('id').eq('account_id', args.accountId).eq('kind', 'google_contacts').eq('config->>email', args.email).maybeSingle()
    if (existing) {
      await db.from('integrations').update({ ...sealed, status: 'connected', last_error: null, last_ok_at: new Date().toISOString() }).eq('id', existing.id)
      return { id: existing.id as string, reconnected: true }
    }
  }
  const { data: row, error } = await db
    .from('integrations')
    .insert({
      account_id: args.accountId,
      kind: 'google_contacts',
      name: args.email ? `Google Contacts (${args.email})`.slice(0, 80) : 'Google Contacts',
      status: 'connected',
      config: { email: args.email, push: true, pull: true, remove_on_delete: false, tag_ids: [] },
      ...sealed,
      created_by: args.userId,
      last_ok_at: new Date().toISOString(),
    })
    .select('id')
    .single()
  if (error || !row) throw new Error(error?.message ?? 'insert failed')
  return { id: row.id as string, reconnected: false }
}

export async function saveGoogleConnection(
  db: SupabaseClient,
  args: { accountId: string; userId: string; email: string | null; refreshToken: string; timezone: string | null },
): Promise<{ id: string; reconnected: boolean }> {
  const sealed = sealSecrets({ refresh_token: args.refreshToken })
  if (args.email) {
    const { data: existing } = await db
      .from('integrations')
      .select('id, config')
      .eq('account_id', args.accountId)
      .eq('kind', 'google_calendar')
      .eq('config->>email', args.email)
      .maybeSingle()
    if (existing) {
      await db.from('integrations').update({ ...sealed, status: 'connected', last_error: null, last_ok_at: new Date().toISOString() }).eq('id', existing.id)
      return { id: existing.id as string, reconnected: true }
    }
  }
  const { data: row, error } = await db
    .from('integrations')
    .insert({
      account_id: args.accountId,
      kind: 'google_calendar',
      name: args.email ? `Google Calendar (${args.email})`.slice(0, 80) : 'Google Calendar',
      status: 'connected',
      config: { ...CALENDAR_DEFAULTS, timezone: args.timezone || CALENDAR_DEFAULTS.timezone, email: args.email },
      ...sealed,
      created_by: args.userId,
      last_ok_at: new Date().toISOString(),
    })
    .select('id')
    .single()
  if (error || !row) throw new Error(error?.message ?? 'insert failed')
  try {
    await insertTools(db, args.accountId, row.id as string, calendarToolRows())
  } catch (e) {
    await db.from('integrations').delete().eq('id', row.id)
    throw e
  }
  // Appointments table + contact fields (best effort; skipped when the plan has no custom fields).
  await ensureSystemTable(db, args.accountId, APPOINTMENTS_PACK)
  return { id: row.id as string, reconnected: false }
}
