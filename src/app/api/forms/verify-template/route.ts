import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { formErrorResponse } from '@/lib/forms/route-helpers'
import { FormError } from '@/lib/forms/server'
import { ensureOtpTemplate, pickOtpNumber } from '@/lib/onboarding/otp-template'

/** Submit the default verification-code (Authentication) template to Meta for this account. Admins and above. */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const db = supabaseAdmin()
    const body = (await request.json().catch(() => ({}))) as { whatsapp_config_id?: unknown }
    const wanted = typeof body.whatsapp_config_id === 'string' ? body.whatsapp_config_id : null
    const configId = await pickOtpNumber(db, ctx.accountId, wanted)
    if (configId === 'invalid') throw new FormError('That WhatsApp number is not connected', 400)
    if (!configId) throw new FormError('Connect a WhatsApp number first', 400)
    const result = await ensureOtpTemplate(db, ctx.accountId, configId)
    if ('error' in result) throw new FormError(result.error, 502)
    return NextResponse.json({ created: result.created, status: result.status })
  } catch (err) {
    return formErrorResponse(err)
  }
}
