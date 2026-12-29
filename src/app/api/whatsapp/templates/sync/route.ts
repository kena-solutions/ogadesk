import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { resolveWabaCredentialsAsync, type WhatsAppConfigRow } from '@/lib/whatsapp/resolve-config'
import { normalizeStatus } from '@/lib/whatsapp/template-status-normalize'
import { alertKindForStatus, alertTemplateChangeAsAdmin } from '@/lib/whatsapp/template-alerts'
import type { AuthTemplateOptions, TemplateButton, TemplateSampleValues } from '@/types'
import { AUTH_BODY_TEXT } from '@/lib/whatsapp/template-validators'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'
import { isUuid } from '@/lib/api/v1/pagination'

const t = getT('Api')

/**
 * Sync message templates from Meta → local message_templates table.
 *
 * The local catalog stores Meta's status enum verbatim (APPROVED /
 * PENDING / REJECTED / PAUSED / DISABLED / IN_APPEAL / PENDING_DELETION)
 * so the edit / resubmit / delete flows can distinguish recoverable
 * states (PAUSED) from terminal ones (DISABLED) and so webhook events
 * land 1:1 without a translation table.
 *
 * Locally-created templates (no Meta counterpart) are NOT deleted -
 * they remain visible so the user can notice drift and clean up.
 */

const META_API_VERSION = 'v21.0'
const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`

interface MetaButton {
  type: string
  text: string
  url?: string
  phone_number?: string
  example?: string[] | string
}

interface MetaTemplateComponent {
  type: string
  text?: string
  format?: string
  /** AUTHENTICATION BODY / FOOTER options. */
  add_security_recommendation?: boolean
  code_expiration_minutes?: number
  buttons?: MetaButton[]
  example?: {
    header_text?: string[]
    header_handle?: string[]
    body_text?: string[][]
  }
}

interface MetaTemplate {
  id: string
  name: string
  language: string
  status: string
  category: string
  components?: MetaTemplateComponent[]
  quality_score?: { score?: string } | string
}

function normalizeCategory(
  meta: string,
): 'Marketing' | 'Utility' | 'Authentication' {
  const upper = meta.toUpperCase()
  if (upper === 'UTILITY') return 'Utility'
  if (upper === 'AUTHENTICATION') return 'Authentication'
  return 'Marketing'
}

function normalizeQualityScore(
  raw: MetaTemplate['quality_score'],
): 'GREEN' | 'YELLOW' | 'RED' | null {
  const score =
    typeof raw === 'string' ? raw : raw?.score ? String(raw.score) : null
  if (!score) return null
  const upper = score.toUpperCase()
  return upper === 'GREEN' || upper === 'YELLOW' || upper === 'RED'
    ? (upper as 'GREEN' | 'YELLOW' | 'RED')
    : null
}

function parseButtons(metaButtons: MetaButton[] | undefined): TemplateButton[] {
  if (!metaButtons?.length) return []
  const out: TemplateButton[] = []
  for (const b of metaButtons) {
    switch (b.type?.toUpperCase()) {
      case 'QUICK_REPLY':
        out.push({ type: 'QUICK_REPLY', text: b.text })
        break
      case 'URL':
        out.push({
          type: 'URL',
          text: b.text,
          url: b.url ?? '',
          example: Array.isArray(b.example) ? b.example[0] : b.example,
        })
        break
      case 'PHONE_NUMBER':
        out.push({
          type: 'PHONE_NUMBER',
          text: b.text,
          phone_number: b.phone_number ?? '',
        })
        break
      case 'COPY_CODE':
        out.push({
          type: 'COPY_CODE',
          text: b.text,
          example: Array.isArray(b.example) ? b.example[0] ?? '' : b.example ?? '',
        })
        break
      case 'OTP':
        // Authentication templates. COPY_CODE / ONE_TAP / ZERO_TAP are all
        // sent the same way (the code as a url-type button parameter).
        out.push({ type: 'OTP', text: b.text || 'Copy code', otp_type: 'COPY_CODE' })
        break
      // FLOW, etc - out of scope for v1; drop silently.
    }
  }
  return out
}

function extractSampleValues(
  body: MetaTemplateComponent | undefined,
  header: MetaTemplateComponent | undefined,
): TemplateSampleValues | null {
  // Meta returns body_text as a 2D array - one row per example set.
  // We take the first row (most templates have exactly one).
  const bodySample = body?.example?.body_text?.[0]
  const headerSample = header?.example?.header_text
  if (!bodySample?.length && !headerSample?.length) return null
  const sv: TemplateSampleValues = {}
  if (bodySample?.length) sv.body = bodySample
  if (headerSample?.length) sv.header = headerSample
  return sv
}

export async function POST(request?: Request) {
  try {
    // Syncing rewrites the account-wide template catalog, which is
    // settings-class data: `canEditSettings` and the message_templates
    // insert/update RLS policies (migration 017) both require 'admin'.
    // Resolving account_id off the profile only proved membership.
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    // Optional body { whatsapp_config_id }: sync just that number instead of all of them.
    let onlyConfigId: string | null = null
    if (request) {
      const body = (await request.json().catch(() => null)) as { whatsapp_config_id?: unknown } | null
      if (body?.whatsapp_config_id != null) {
        if (typeof body.whatsapp_config_id !== 'string' || !isUuid(body.whatsapp_config_id)) {
          return NextResponse.json({ error: 'whatsapp_config_id must be a valid id.' }, { status: 400 })
        }
        onlyConfigId = body.whatsapp_config_id
      }
    }

    const { data: configs, error: configsError } = await supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)

    if (configsError) {
      return NextResponse.json(
        { error: t('common.whatsappNotConfiguredConnect') },
        { status: 400 },
      )
    }

    const withWaba = ((configs ?? []) as WhatsAppConfigRow[]).filter((c) => c.waba_id)
    // Two connections on the same WhatsApp Business Account share one template catalog:
    // sync that catalog once, or every template would be imported twice.
    const sameWaba = (c: WhatsAppConfigRow) => withWaba.filter((o) => o.waba_id === c.waba_id).map((o) => o.id)
    const wanted = onlyConfigId ? withWaba.filter((c) => c.id === onlyConfigId) : withWaba
    const seenWabas = new Set<string>()
    const connections = wanted.filter((c) => (seenWabas.has(c.waba_id as string) ? false : (seenWabas.add(c.waba_id as string), true)))
    if (connections.length === 0) {
      return NextResponse.json({ error: t('common.wabaIdMissing') }, { status: 400 })
    }

    let inserted = 0
    let updated = 0
    const errors: { name: string; language: string; message: string }[] = []
    let anyTruncated = false
    let totalTemplates = 0

    // Sync is account-wide - loop over every connection so an account
    // with more than one WABA gets every connection's catalog synced
    // in one call, rather than requiring a separate call per connection.
    for (const config of connections) {
      const accessToken = (await resolveWabaCredentialsAsync(config)).accessToken

      const metaTemplates: MetaTemplate[] = []
      let nextUrl:
        | string
        | null = `${META_API_BASE}/${config.waba_id}/message_templates?limit=100&fields=id,name,language,status,category,components,quality_score`
      const PAGE_CAP = 20
      let pageCount = 0

      while (nextUrl && pageCount < PAGE_CAP) {
        pageCount++
        const metaRes: Response = await fetch(nextUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
        })

        if (!metaRes.ok) {
          let metaErr = t('templates.metaApiStatus', { status: metaRes.status })
          try {
            const body = await metaRes.json()
            if (body?.error?.message) metaErr = body.error.message
          } catch {
            // response wasn't JSON - keep the fallback
          }
          errors.push({ name: '*', language: '*', message: `${config.label ?? config.phone_number_id}: ${metaErr}` })
          nextUrl = null
          continue
        }

        const metaBody: {
          data?: MetaTemplate[]
          paging?: { next?: string }
        } = await metaRes.json()
        if (metaBody.data) metaTemplates.push(...metaBody.data)
        nextUrl = metaBody.paging?.next ?? null
      }
      if (pageCount >= PAGE_CAP && nextUrl !== null) anyTruncated = true
      totalTemplates += metaTemplates.length

      for (const t of metaTemplates) {
      const body = (t.components ?? []).find((c) => c.type === 'BODY')
      const header = (t.components ?? []).find((c) => c.type === 'HEADER')
      const footer = (t.components ?? []).find((c) => c.type === 'FOOTER')
      const buttons = (t.components ?? []).find((c) => c.type === 'BUTTONS')

      const parsedButtons = parseButtons(buttons?.buttons)
      const sampleValues = extractSampleValues(body, header)
      const isAuth = normalizeCategory(t.category) === 'Authentication'
      // Meta writes AUTHENTICATION wording and may not return the body text;
      // keep display text and the options we need to show/recreate it.
      const authConfig: AuthTemplateOptions | null = isAuth
        ? {
            add_security_recommendation: body?.add_security_recommendation ?? true,
            code_expiration_minutes: footer?.code_expiration_minutes ?? 10,
            otp_type: 'COPY_CODE',
          }
        : null

      const headerFormat = header?.format?.toUpperCase()
      const headerType =
        headerFormat === 'TEXT' ||
        headerFormat === 'IMAGE' ||
        headerFormat === 'VIDEO' ||
        headerFormat === 'DOCUMENT'
          ? headerFormat.toLowerCase()
          : null

      const row = {
        // Account tenancy. account_id is NOT NULL on message_templates
        // post-017, so an INSERT without it errors.
        account_id: accountId,
        whatsapp_config_id: config.id,
        name: t.name,
        category: normalizeCategory(t.category),
        language: t.language,
        header_type: headerType,
        header_content: header?.text ?? null,
        header_handle: header?.example?.header_handle?.[0] ?? null,
        body_text: body?.text || (isAuth ? AUTH_BODY_TEXT : ''),
        footer_text:
          footer?.text ??
          (isAuth && authConfig ? `This code expires in ${authConfig.code_expiration_minutes} minutes.` : null),
        auth_config: authConfig,
        buttons: parsedButtons.length ? parsedButtons : null,
        sample_values: sampleValues,
        status: normalizeStatus(t.status),
        meta_template_id: t.id,
        quality_score: normalizeQualityScore(t.quality_score),
        updated_at: new Date().toISOString(),
      }

      // The same template may already be here under another connection of this WABA (or none): update it, never add a copy.
      const owners = sameWaba(config)
      const { data: matches, error: lookupErr } = await supabase
        .from('message_templates')
        .select('id, status, whatsapp_config_id, meta_template_id')
        .eq('account_id', accountId)
        .eq('name', t.name)
        .eq('language', t.language)
        .or(`whatsapp_config_id.in.(${owners.join(',')}),whatsapp_config_id.is.null`)
        .order('updated_at', { ascending: false })
        .order('id')
      const rows = (matches ?? []) as { id: string; status: string; whatsapp_config_id: string | null; meta_template_id: string | null }[]
      const existing = rows.find((m) => m.meta_template_id === t.id) ?? rows.find((m) => m.whatsapp_config_id === config.id) ?? rows[0]

      if (lookupErr) {
        errors.push({
          name: t.name,
          language: t.language,
          message: lookupErr.message,
        })
        continue
      }

      if (existing?.id) {
        const { error: updErr } = await supabase
          .from('message_templates')
          .update({ ...row, whatsapp_config_id: existing.whatsapp_config_id ?? config.id })
          .eq('id', existing.id)
        if (updErr) {
          errors.push({
            name: t.name,
            language: t.language,
            message: updErr.message,
          })
        } else {
          updated++
          // A status change found by the sync (approved, rejected, paused...) is worth telling the team about.
          const kind = row.status !== existing.status ? alertKindForStatus(row.status) : null
          if (kind) {
            await alertTemplateChangeAsAdmin({
              accountId,
              templateId: existing.id,
              name: t.name,
              kind,
              whatsappConfigId: config.id,
            })
          }
        }
      } else {
        const { error: insErr } = await supabase
          .from('message_templates')
          .insert({ ...row, user_id: userId })
        if (insErr) {
          errors.push({
            name: t.name,
            language: t.language,
            message: insErr.message,
          })
        } else {
          inserted++
        }
      }
      }
    }

    return NextResponse.json({
      success: errors.length === 0,
      total: totalTemplates,
      inserted,
      updated,
      errors,
      truncated: anyTruncated,
    })
  } catch (error) {
    // Auth failures map to 401/403 rather than being folded into the
    // generic 500 below, which surfaces `error.message` as a sync failure.
    if (
      error instanceof UnauthorizedError ||
      error instanceof ForbiddenError
    ) {
      return toErrorResponse(error)
    }
    console.error('Error syncing WhatsApp templates:', error)
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : t('templates.syncFailed'),
      },
      { status: 500 },
    )
  }
}
