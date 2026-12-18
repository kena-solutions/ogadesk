import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { resolveWhatsAppConfig, resolveWhatsAppCredentialsAsync, AmbiguousConnectionError, NoConnectionError } from '@/lib/whatsapp/resolve-config'
import type { SendTimeParams } from '@/lib/whatsapp/template-send-builder'
import { resolveTemplateRow, templateBodyParams } from '@/lib/whatsapp/template-body'
import { recordBroadcastMessage } from '@/lib/whatsapp/broadcast-message'
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils'
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

interface BroadcastResult {
  phone: string
  status: 'sent' | 'failed'
  whatsapp_message_id?: string
  error?: string
}

/**
 * Two input shapes are accepted:
 *
 *   NEW (preferred - supports per-recipient variable substitution):
 *     {
 *       recipients: Array<{ phone: string; params: string[] }>,
 *       template_name, template_language
 *     }
 *
 *   LEGACY (all phones receive the same params - kept so existing
 *   callers don't break):
 *     {
 *       phone_numbers: string[],
 *       template_params: string[],
 *       template_name, template_language
 *     }
 *
 * Previous implementation only supported the legacy shape, and the
 * sending hook was forced to ship every batch with `templateParams[0]`
 * - meaning every recipient got contact-0's personalization. The new
 * shape is what actually fixes that.
 */
interface NewRecipient {
  phone: string
  /** Set by the dashboard so the message is saved in this contact's chat. */
  contact_id?: string
  /** Body variable values, one per {{N}}. Legacy field. */
  params?: string[]
  /**
   * Structured per-send values (header text variable, media URL
   * override, URL/COPY_CODE button values). When set, takes
   * precedence over `params` for the body too - see
   * sendTemplateMessage for the merge rules.
   */
  messageParams?: SendTimeParams
}

export async function POST(request: Request) {
  try {
    // Requires the 'agent' role - `canSendMessages` in lib/auth/roles is
    // explicit that running broadcasts is a write operation and that
    // viewers are read-only.
    //
    // This endpoint calls Meta before it writes anything, so unlike the
    // rest of the app no RLS policy backstops a missing role check -
    // resolving `account_id` straight off the profile (which only needs
    // 'viewer') was the ONLY gate, and it let a viewer blast a template
    // to arbitrary phone numbers from the account's WhatsApp number.
    // Nothing about that is recoverable after the fact, so the check has
    // to happen here.
    const { supabase, accountId, userId } = await requireRole('agent')

    // Per-user broadcast budget. Note: this limits how often a user
    // can *start* a campaign, not how many messages go out inside
    // one - the fan-out loop below runs without additional gating.
    const limit = checkRateLimit(`broadcast:${userId}`, RATE_LIMITS.broadcast)
    if (!limit.success) {
      return rateLimitResponse(limit)
    }

    const body = await request.json()
    const {
      recipients: newRecipients,
      phone_numbers,
      template_name,
      template_language,
      template_params,
      whatsapp_config_id,
    } = body

    // Normalize to a list of {phone, params} regardless of shape.
    let recipients: NewRecipient[]
    if (Array.isArray(newRecipients) && newRecipients.length > 0) {
      recipients = newRecipients
    } else if (Array.isArray(phone_numbers) && phone_numbers.length > 0) {
      const shared: string[] = Array.isArray(template_params)
        ? template_params
        : []
      recipients = phone_numbers.map((phone: string) => ({
        phone,
        params: shared,
      }))
    } else {
      return NextResponse.json(
        {
          error:
            t('broadcast.recipientsRequired'),
        },
        { status: 400 }
      )
    }

    if (!template_name) {
      return NextResponse.json(
        { error: t('broadcast.templateNameRequired') },
        { status: 400 }
      )
    }

    let config
    try {
      config = await resolveWhatsAppConfig(supabase, accountId, whatsapp_config_id)
    } catch (err) {
      if (err instanceof AmbiguousConnectionError) {
        return NextResponse.json(
          { error: 'This account has more than one WhatsApp connection, specify whatsapp_config_id.' },
          { status: 400 }
        )
      }
      if (err instanceof NoConnectionError) {
        return NextResponse.json(
          { error: t('common.whatsappNotConfiguredSetup') },
          { status: 400 }
        )
      }
      throw err
    }

    const accessToken = (await resolveWhatsAppCredentialsAsync(config)).accessToken

    // Load the template row once so sendTemplateMessage can build
    // header + button components on each iteration. Loading inside
    // the loop would N+1 against Supabase for every recipient.
    // Guard against a malformed local row crashing every send in
    // the loop with the same opaque TypeError - fail loudly once.
    const resolvedTemplate = await resolveTemplateRow(
      supabase,
      accountId,
      template_name,
      template_language,
      config.id,
    )
    if (resolvedTemplate.malformed) {
      return NextResponse.json(
        {
          error:
            t('broadcast.templateMalformed'),
        },
        { status: 500 },
      )
    }
    const templateRow = resolvedTemplate.row

    const results: BroadcastResult[] = []
    let sentCount = 0
    let failedCount = 0

    // Suppression list: never message a blocked contact, even if the
    // caller's audience still includes them (the browser can't be trusted).
    const digitsOf = (phone: string) => String(phone ?? '').replace(/\D/g, '')
    const blockedPhones = new Set<string>()
    const allDigits = [...new Set(recipients.map((r) => digitsOf(r.phone)).filter(Boolean))]
    for (let i = 0; i < allDigits.length; i += 200) {
      const { data: blockedRows } = await supabase
        .from('contacts')
        .select('phone_normalized')
        .eq('account_id', accountId)
        // blocked, or archived by a lower plan
        .or('blocked_at.not.is.null,plan_archived_at.not.is.null')
        .in('phone_normalized', allDigits.slice(i, i + 200))
      for (const row of blockedRows ?? []) blockedPhones.add(row.phone_normalized as string)
    }

    // Only the account's own contacts, and only with the number being messaged,
    // so a caller cannot write into an unrelated chat.
    const contactPhones = new Map<string, string>()
    const contactIds = [...new Set(recipients.map((r) => r.contact_id).filter((id): id is string => typeof id === 'string'))]
    for (let i = 0; i < contactIds.length; i += 200) {
      const { data: rows } = await supabase
        .from('contacts')
        .select('id, phone')
        .eq('account_id', accountId)
        .in('id', contactIds.slice(i, i + 200))
      for (const row of rows ?? []) contactPhones.set(row.id as string, digitsOf(row.phone as string))
    }

    for (const recipient of recipients) {
      if (blockedPhones.has(digitsOf(recipient.phone))) {
        results.push({
          phone: recipient.phone,
          status: 'failed',
          error: t('broadcast.contactBlocked'),
        })
        failedCount++
        continue
      }
      const sanitized = sanitizePhoneForMeta(recipient.phone)

      if (!isValidE164(sanitized)) {
        results.push({
          phone: recipient.phone,
          status: 'failed',
          error: t('broadcast.invalidPhoneFormat'),
        })
        failedCount++
        continue
      }

      // Retry with phone variants on "not in allowed list" so numbers
      // that differ only in a trunk-prefix 0 still reach recipients.
      const variants = phoneVariants(sanitized)
      let sentMessageId: string | null = null
      let lastError: string | null = null

      for (const variant of variants) {
        try {
          const result = await sendTemplateMessage({
            phoneNumberId: config.phone_number_id,
            accessToken,
            to: variant,
            templateName: template_name,
            language: resolvedTemplate.language,
            template: templateRow ?? undefined,
            messageParams: recipient.messageParams,
            params: recipient.params ?? [],
          })
          sentMessageId = result.messageId
          lastError = null
          break
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : t('common.unknownError')
          if (!isRecipientNotAllowedError(errorMessage)) {
            lastError = errorMessage
            break
          }
          lastError = errorMessage
          // retry with next variant
        }
      }

      if (sentMessageId) {
        results.push({
          phone: recipient.phone,
          status: 'sent',
          whatsapp_message_id: sentMessageId,
        })
        sentCount++
        const contactId = recipient.contact_id
        if (contactId && contactPhones.get(contactId) === digitsOf(recipient.phone)) {
          await recordBroadcastMessage(supabase, {
            accountId,
            contactId,
            userId,
            configId: config.id,
            templateName: template_name,
            templateRow,
            params: templateBodyParams(recipient.params, recipient.messageParams),
            messageParams: recipient.messageParams,
            waMessageId: sentMessageId,
          })
        }
      } else {
        console.error(
          `Failed to send broadcast to ${recipient.phone}:`,
          lastError
        )
        results.push({
          phone: recipient.phone,
          status: 'failed',
          error: lastError || t('common.unknownError'),
        })
        failedCount++
      }
    }

    return NextResponse.json({
      success: true,
      total: recipients.length,
      sent: sentCount,
      failed: failedCount,
      results,
    })
  } catch (error) {
    // requireRole throws Unauthorized/Forbidden; toErrorResponse maps
    // those to 401/403 and collapses anything else to a generic 500.
    console.error('Error in WhatsApp broadcast POST:', error)
    return toErrorResponse(error)
  }
}
