// Everything an automation step or trigger can point at, in one read: for the AI that writes automations in the
// builder and for the assistant / connector (list_automation_options). Service-role client, account id already
// authorised.

import type { SupabaseClient } from '@supabase/supabase-js'

import { listFromOptions } from '@/lib/channels/email/from'
import { listSmsSenders } from '@/lib/channels/sms/campaign'

const MAX = 100

export interface Named {
  id: string
  name: string
}

export interface AutomationOptions {
  tags: Named[]
  team: Named[]
  pipelines: (Named & { stages: Named[] })[]
  custom_fields: (Named & { type: string })[]
  segments: Named[]
  forms: Named[]
  ai_agents: Named[]
  /** Approved WhatsApp templates. */
  whatsapp_templates: { name: string; language: string; body: string }[]
  whatsapp_numbers: Named[]
  /** Ready, non-transactional templates only: the others cannot be sent by a step. */
  email_templates: Named[]
  /** `kind` says which step setting the id goes in: email_sender_id or mailbox_id. */
  email_senders: (Named & { kind: 'sender' | 'mailbox' })[]
  sms_templates: Named[]
  sms_senders: Named[]
}

type Row = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** A list that could not be read (a channel the plan does not have, say) is an empty one, never a failed request. */
async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  try {
    const { data, error } = await query
    if (error) {
      console.error('[automation options]', error)
      return []
    }
    return (data ?? []) as Row[]
  } catch (e) {
    console.error('[automation options]', e)
    return []
  }
}

const named = (list: Row[], name = 'name', id = 'id'): Named[] => list.map((r) => ({ id: str(r[id]), name: str(r[name]) }))

export async function loadAutomationOptions(db: SupabaseClient, accountId: string): Promise<AutomationOptions> {
  const from = (table: string, columns: string) => db.from(table).select(columns).eq('account_id', accountId)
  const templates = (table: 'email_templates' | 'sms_templates') =>
    rows(from(table, 'id, name').eq('status', 'ready').neq('category', 'transactional').order('updated_at', { ascending: false }).limit(MAX))

  const [tags, team, pipelines, stages, fields, segments, forms, agents, wa, numbers, emails, sms, emailFrom, smsFrom] = await Promise.all([
    rows(from('tags', 'id, name').order('name').limit(MAX)),
    rows(from('profiles', 'user_id, full_name, email').limit(MAX)),
    rows(from('pipelines', 'id, name').order('name').limit(MAX)),
    rows(db.from('pipeline_stages').select('id, name, pipeline_id, pipelines!inner(account_id)').eq('pipelines.account_id', accountId).order('position').limit(500)),
    rows(from('custom_fields', 'id, field_name, field_type').order('field_name').limit(MAX)),
    rows(from('segments', 'id, name').order('name').limit(MAX)),
    rows(from('forms', 'id, name').is('archived_at', null).order('name').limit(MAX)),
    rows(from('ai_agents', 'id, name').order('created_at').limit(MAX)),
    rows(from('message_templates', 'name, language, body_text').eq('status', 'APPROVED').order('name').limit(MAX)),
    rows(from('whatsapp_config', 'id, label, verified_name, display_phone_number').limit(MAX)),
    templates('email_templates'),
    templates('sms_templates'),
    listFromOptions(db, accountId).catch(() => []),
    listSmsSenders(db).catch(() => []),
  ])

  return {
    tags: named(tags),
    team: team.map((m) => ({ id: str(m.user_id), name: str(m.full_name) || str(m.email) })),
    pipelines: named(pipelines).map((p) => ({ ...p, stages: named(stages.filter((s) => s.pipeline_id === p.id)) })),
    custom_fields: fields.map((f) => ({ id: str(f.id), name: str(f.field_name), type: str(f.field_type) })),
    segments: named(segments),
    forms: named(forms),
    ai_agents: named(agents),
    whatsapp_templates: wa.map((t) => ({ name: str(t.name), language: str(t.language) || 'en_US', body: str(t.body_text).slice(0, 300) })),
    whatsapp_numbers: numbers.map((n) => ({ id: str(n.id), name: str(n.label) || str(n.verified_name) || str(n.display_phone_number) })),
    email_templates: named(emails),
    email_senders: emailFrom.map((o) => ({
      id: o.senderId ?? o.mailboxId ?? '',
      kind: o.senderId ? ('sender' as const) : ('mailbox' as const),
      name: o.name ? `${o.name} <${o.address}>` : o.address,
    })),
    sms_templates: named(sms),
    sms_senders: smsFrom.map((s) => ({ id: s.id, name: s.value })),
  }
}
