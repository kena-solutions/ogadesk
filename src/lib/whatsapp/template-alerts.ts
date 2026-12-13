import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { queueTemplateStatusEmails } from '@/lib/email/queue'

// Tell the people who run the workspace (owners and admins) when WhatsApp reviews, rejects or pauses one of
// their message templates, or when a submission fails. Best effort: never throws, because a missed alert
// must not break the webhook, the sync or the submit that triggered it.

export type TemplateAlertKind = 'approved' | 'rejected' | 'paused' | 'disabled' | 'submit_failed' | 'submitted'

const NOTIFICATION_TYPE = {
  approved: 'template_approved',
  rejected: 'template_rejected',
  submit_failed: 'template_submit_failed',
  submitted: 'template_status',
  paused: 'template_status',
  disabled: 'template_status',
} as const

/** Which alert, if any, a template status change deserves (PENDING and the rest stay quiet). */
export function alertKindForStatus(status: string | null | undefined): TemplateAlertKind | null {
  switch (status) {
    case 'APPROVED': return 'approved'
    case 'REJECTED': return 'rejected'
    case 'PAUSED': return 'paused'
    case 'DISABLED': return 'disabled'
    default: return null
  }
}

export function templateAlertText(kind: TemplateAlertKind, name: string, numberLabel: string | null, reason?: string | null) {
  const on = numberLabel ? ` on ${numberLabel}` : ''
  switch (kind) {
    case 'approved':
      return { title: `Template "${name}" was approved`, body: `WhatsApp approved it${on}. You can send it now.` }
    case 'rejected':
      return { title: `Template "${name}" was rejected`, body: `WhatsApp rejected it${on}${reason ? `: ${reason}` : '.'}` }
    case 'paused':
      return { title: `Template "${name}" was paused`, body: `WhatsApp paused it${on}, usually because customers reported it or gave it low ratings.` }
    case 'disabled':
      return { title: `Template "${name}" was disabled`, body: `WhatsApp disabled it${on}. Create a new version to keep sending.` }
    case 'submitted':
      return { title: `Template "${name}" was submitted`, body: `Sent to WhatsApp for review${on}. We'll tell you when it's approved.` }
    case 'submit_failed':
      return { title: `Template "${name}" couldn't be submitted`, body: `${reason || 'WhatsApp did not accept it.'} Open Templates and tap Retry.` }
  }
}

export interface TemplateAlert {
  accountId: string
  templateId: string
  name: string
  kind: TemplateAlertKind
  reason?: string | null
  whatsappConfigId?: string | null
}

/** The number's name (label, business name or phone), only when the workspace has more than one. */
async function numberLabel(db: SupabaseClient, accountId: string, configId?: string | null): Promise<string | null> {
  if (!configId) return null
  const { data } = await db.from('whatsapp_config').select('id, label, verified_name, display_phone_number').eq('account_id', accountId)
  const rows = (data ?? []) as { id: string; label: string | null; verified_name: string | null; display_phone_number: string | null }[]
  if (rows.length < 2) return null
  const c = rows.find((r) => r.id === configId)
  return c ? c.label || c.verified_name || c.display_phone_number || null : null
}

export async function alertTemplateChange(db: SupabaseClient, a: TemplateAlert): Promise<void> {
  try {
    const label = await numberLabel(db, a.accountId, a.whatsappConfigId)
    const { title, body } = templateAlertText(a.kind, a.name, label, a.reason)
    const type = NOTIFICATION_TYPE[a.kind]

    // Meta redelivers webhooks; don't tell people twice about the same thing.
    const since = new Date(Date.now() - 10 * 60_000).toISOString()
    const { count } = await db
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', a.accountId)
      .eq('type', type)
      .eq('title', title)
      .gte('created_at', since)
    if (count && count > 0) return

    const { data } = await db.from('account_members').select('user_id').eq('account_id', a.accountId).in('account_role', ['owner', 'admin'])
    const rows = ((data ?? []) as { user_id: string }[]).map((m) => ({ account_id: a.accountId, user_id: m.user_id, type, title, body }))
    if (rows.length > 0) await db.from('notifications').insert(rows)

    // The same news by email, so it reaches people who are not in the app.
    await queueTemplateStatusEmails(db, a.accountId, { templateId: a.templateId, template: a.name, status: a.kind, number: label, reason: a.reason })
  } catch (err) {
    console.error('[template-alerts] failed:', err instanceof Error ? err.message : err)
  }
}

/** For callers holding a user-scoped client (notifications are written with the service role). Never throws. */
export async function alertTemplateChangeAsAdmin(a: TemplateAlert): Promise<void> {
  try {
    await alertTemplateChange(supabaseAdmin(), a)
  } catch (err) {
    console.error('[template-alerts] failed:', err instanceof Error ? err.message : err)
  }
}
