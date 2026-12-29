// What POST /api/v1/messages can send by email or SMS: the ready transactional templates, what each needs from
// the caller, and who it can be from.

import type { SupabaseClient } from '@supabase/supabase-js'

import { listFromOptions } from '@/lib/channels/email/from'
import { listSmsSenders } from '@/lib/channels/sms/campaign'
import type { TemplateParam } from './params'
import { usesContact } from './variable-tags'

interface Row {
  id: string
  name: string
  params: TemplateParam[] | null
  subject?: string | null
  preview_text?: string | null
  body?: string | null
  html?: string | null
}

export async function transactionalTemplates(db: SupabaseClient, accountId: string, channel: 'email' | 'sms') {
  const columns = channel === 'email' ? 'id, name, params, subject, preview_text, body, html' : 'id, name, params, body'
  const { data, error } = await db
    .from(channel === 'email' ? 'email_templates' : 'sms_templates')
    .select(columns)
    .eq('account_id', accountId)
    .eq('category', 'transactional')
    .eq('status', 'ready')
    .order('updated_at', { ascending: false })
    .limit(100)
  if (error) throw new Error(`Could not read the templates: ${error.message}`)
  const senders =
    channel === 'email'
      ? (await listFromOptions(db, accountId)).map((o) => ({ from: o.address, ...(o.name ? { name: o.name } : {}) }))
      : (await listSmsSenders(db)).map((s) => ({ from: s.value }))
  return {
    templates: ((data ?? []) as unknown as Row[]).map((t) => ({
      id: t.id,
      name: t.name,
      ...(channel === 'email' ? { subject: t.subject ?? '' } : {}),
      params: (t.params ?? []).map((p) => p.key),
      needs_contact_id: usesContact(channel, ...[t.subject, t.preview_text, t.body, t.html].map((s) => s ?? '')),
    })),
    senders,
  }
}
