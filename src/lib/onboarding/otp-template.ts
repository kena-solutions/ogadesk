import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { submitTemplateForAccount } from '@/lib/whatsapp/template-submit'
import { retryTemplateForAccount } from '@/lib/whatsapp/template-retry'
import { canRetryTemplate } from '@/lib/whatsapp/template-retry-rules'
import type { TemplatePayload } from '@/lib/whatsapp/template-validators'
import { crmTrack } from '@/lib/crm'

export const OTP_TEMPLATE_NAME = 'otp_verification'
export const OTP_TEMPLATE_LANGUAGE = 'en_US'

export type EnsureOtpTemplateResult =
  | { created: false; status: string | null }
  | { created: true; status: string | null }
  | { created: false; error: string }

/**
 * Make sure a connection has the default authentication template that
 * POST /api/v1/verifications uses (`otp_verification`, en_US, copy-code, 10 min).
 * Idempotent: if a row with that name exists for this connection nothing new is created,
 * except that one which never reached WhatsApp (failed submission) or was rejected is tried
 * again, so "Retry" works. Needs the service-role client.
 */
export async function ensureOtpTemplate(
  db: SupabaseClient,
  accountId: string,
  configId: string,
): Promise<EnsureOtpTemplateResult> {
  const { data: existing } = await db
    .from('message_templates')
    .select('id, status, meta_template_id, category')
    .eq('account_id', accountId)
    .eq('whatsapp_config_id', configId)
    .eq('name', OTP_TEMPLATE_NAME)
    .limit(1)
  const userId = await resolveAuditUserId(db, accountId)
  if (existing && existing.length > 0) {
    const row = existing[0] as { id: string; status: string | null; meta_template_id: string | null; category: string | null }
    if (!canRetryTemplate(row)) return { created: false, status: row.status ?? null }
    const retried = await retryTemplateForAccount(db, accountId, userId, row.id)
    const out = (await retried.json().catch(() => ({}))) as { error?: string; template?: { status?: string } }
    if (!retried.ok) return { created: false, error: out.error ?? `Template submission failed (${retried.status})` }
    return { created: true, status: out.template?.status ?? null }
  }

  const payload = {
    name: OTP_TEMPLATE_NAME,
    category: 'Authentication',
    language: OTP_TEMPLATE_LANGUAGE,
    body_text: '',
    auth_options: { add_security_recommendation: true, code_expiration_minutes: 10, otp_type: 'COPY_CODE' },
    whatsapp_config_id: configId,
  } as unknown as TemplatePayload

  const res = await submitTemplateForAccount(db, accountId, userId, payload)
  const body = (await res.json().catch(() => ({}))) as { error?: string; template?: { status?: string } }
  if (!res.ok) return { created: false, error: body.error ?? `Template submission failed (${res.status})` }

  await crmTrack('otp_template_created', { accountId })
  return { created: true, status: body.template?.status ?? null }
}

/** True when the workspace said it will use the Developer API. */
export async function wantsDeveloperSetup(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data } = await db.from('accounts').select('use_cases').eq('id', accountId).maybeSingle()
  return Array.isArray(data?.use_cases) && (data.use_cases as string[]).includes('developer')
}

/**
 * Which connected number the default authentication template is created for. A chosen number must belong to the
 * workspace and be connected ('invalid' otherwise). With no choice, prefer a number whose template did not fail, so a
 * broken one (e.g. the Meta test number) is not retried forever while a working number sits unused.
 */
export async function pickOtpNumber(
  db: SupabaseClient,
  accountId: string,
  wanted: string | null,
): Promise<string | null | 'invalid'> {
  const { data: configs } = await db
    .from('whatsapp_config')
    .select('id')
    .eq('account_id', accountId)
    .eq('status', 'connected')
    .order('created_at', { ascending: true })
  const ids = ((configs ?? []) as { id: string }[]).map((c) => c.id)
  if (wanted) return ids.includes(wanted) ? wanted : 'invalid'
  if (ids.length === 0) return null
  const { data: tpls } = await db
    .from('message_templates')
    .select('whatsapp_config_id, status, meta_template_id')
    .eq('account_id', accountId)
    .eq('name', OTP_TEMPLATE_NAME)
  const failed = new Set(
    ((tpls ?? []) as { whatsapp_config_id: string | null; status: string | null; meta_template_id: string | null }[])
      .filter((x) => !x.meta_template_id && (x.status ?? 'DRAFT') === 'DRAFT')
      .map((x) => x.whatsapp_config_id),
  )
  return ids.find((id) => !failed.has(id)) ?? ids[0]
}
