import type { SupabaseClient } from '@supabase/supabase-js'

import { platformEmailEnabled, sendPlatformEmail } from '@/lib/email/platform'
import { renderEmail } from '@/lib/email/render'

import { matchLink, type ShareLink } from './share-links'
import type { FormField, FormSettings } from './types'

// "Every N leads from a link" email: one message each time a UTM combination collects another N leads.
// Counting is per (source, medium, campaign) as the leads carry them; the link name is only the label.

export const DEFAULT_DIGEST_EVERY = 10

/** True when this is the 10th, 20th, 30th... lead. */
export function digestDue(count: number, every: number): boolean {
  return every >= 1 && count > 0 && count % every === 0
}

type Db = SupabaseClient

/** Count accepted, non-test leads of the form that came with exactly this source / medium / campaign. */
async function countForUtm(db: Db, formId: string, utm: Record<string, string>): Promise<number> {
  let q = db.from('form_submissions').select('id', { count: 'exact', head: true }).eq('form_id', formId).eq('is_test', false).in('outcome', ['accepted', 'held'])
  for (const k of ['source', 'medium', 'campaign'] as const) {
    const v = (utm[k] ?? '').trim()
    q = v ? q.filter(`utm->>${k}`, 'eq', v) : q.or(`utm->>${k}.is.null,utm->>${k}.eq.`)
  }
  const { count } = await q
  return count ?? 0
}

/** Runs after a lead is saved. Returns a short note ("off", "not due") for the step log, or throws when sending failed. */
export async function sendDigestIfDue(
  db: Db,
  args: { accountId: string; formId: string; formName: string; settings: FormSettings; fields: FormField[]; submissionId: string; utm: Record<string, string> },
): Promise<string> {
  const cfg = args.settings.notify.email
  if (cfg?.enabled === false) return 'off'
  const every = cfg?.every ?? DEFAULT_DIGEST_EVERY

  const { data: self } = await db.from('form_submissions').select('is_test').eq('id', args.submissionId).maybeSingle()
  if ((self as { is_test?: boolean } | null)?.is_test) return 'test lead'

  const count = await countForUtm(db, args.formId, args.utm)
  if (!digestDue(count, every)) return 'not due'
  if (!(await platformEmailEnabled(db))) return 'email not configured'

  // The owner gives the language (and the address, unless another one was typed in the form).
  const { data: owners } = await db.from('profiles').select('email, full_name, locale').eq('account_id', args.accountId).eq('account_role', 'owner').not('email', 'is', null).limit(1)
  const owner = ((owners ?? []) as { email: string; full_name?: string | null; locale?: string | null }[])[0]
  const to = cfg?.to || owner?.email
  if (!to) return 'no recipient'

  // The latest `every` leads of this combination.
  let q = db.from('form_submissions').select('answers, created_at').eq('form_id', args.formId).eq('is_test', false).in('outcome', ['accepted', 'held'])
  for (const k of ['source', 'medium', 'campaign'] as const) {
    const v = (args.utm[k] ?? '').trim()
    q = v ? q.filter(`utm->>${k}`, 'eq', v) : q.or(`utm->>${k}.is.null,utm->>${k}.eq.`)
  }
  const { data: rows } = await q.order('created_at', { ascending: false }).limit(Math.min(every, 25))
  const nameId = args.fields.find((f) => f.kind === 'name')?.id
  const phoneId = args.fields.find((f) => f.kind === 'phone')?.id
  const val = (a: Record<string, { value: unknown }> | null, id?: string) => (id && a?.[id] ? String(a[id].value ?? '') : '')
  const leads = ((rows ?? []) as { answers: Record<string, { value: unknown }> | null; created_at: string }[]).map((r) => ({
    name: val(r.answers, nameId),
    phone: val(r.answers, phoneId),
    at: r.created_at,
  }))

  const links = (args.settings.shareLinks ?? []) as ShareLink[]
  const m = matchLink(args.utm, links)
  const link = m.name ?? [args.utm.source, args.utm.medium, args.utm.campaign].filter(Boolean).join(' / ')
  const mail = await renderEmail('lead_digest', owner?.locale, {
    name: cfg?.to ? '' : String(owner?.full_name ?? '').trim().split(/\s+/)[0] ?? '',
    form: args.formName,
    link,
    count,
    leads: leads.map((l) => `${l.name || '-'} · ${l.phone || '-'} · ${l.at.slice(0, 10)}`),
    path: `/forms/${args.formId}`,
  })
  const r = await sendPlatformEmail({ to: { email: to }, subject: mail.subject, html: mail.html, text: mail.text, tags: ['form-digest'] })
  if (!r.ok) throw new Error(r.error)
  return `sent to ${to}`
}
