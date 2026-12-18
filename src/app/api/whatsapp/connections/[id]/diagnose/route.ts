// POST /api/whatsapp/connections/[id]/diagnose - ask Meta what OgaDesk's token can actually do on this number's
// WhatsApp account, and say it in plain words. Admin only. Creates and immediately deletes one tiny test template. Never returns
// a token.

import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { metaValue } from '@/lib/platform-config'
import { resolveWhatsAppConfig, resolveWabaCredentialsAsync, resolveWhatsAppCredentialsAsync, NoConnectionError } from '@/lib/whatsapp/resolve-config'

const BASE = `https://graph.facebook.com/${'v21.0'}`

async function graph(path: string, token: string, post?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: post ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(post ? { 'Content-Type': 'application/json' } : {}) },
    ...(post ? { body: JSON.stringify(post) } : {}),
  })
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string; code?: number; error_subcode?: number } }
  return { ok: res.ok, status: res.status, body }
}

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { id } = await params
    let config
    try {
      config = await resolveWhatsAppConfig(supabase, accountId, id)
    } catch (err) {
      if (err instanceof NoConnectionError) return NextResponse.json({ error: 'Number not found.' }, { status: 404 })
      throw err
    }
    const wabaId = config.waba_id
    if (!wabaId) return NextResponse.json({ error: 'This number has no WhatsApp account id saved.' }, { status: 400 })

    const creds = await resolveWabaCredentialsAsync(config)
    const appId = await metaValue('META_APP_ID')
    const appSecret = await metaValue('META_APP_SECRET')
    const findings: { level: 'ok' | 'problem' | 'info'; text: string }[] = []

    findings.push({
      level: config.mode === 'shared' && !config.waba_access_token ? 'problem' : 'info',
      text: config.mode === 'shared' && !config.waba_access_token
        ? 'No access from the WhatsApp signup is saved for this number, so the platform token is used. Reconnect this number once.'
        : 'Using the access saved from this number\'s WhatsApp signup.',
    })

    // 1. What the token is and which permissions it carries.
    let scopes: string[] = []
    let wabaGranted: boolean | null = null
    if (appId && appSecret) {
      const dbg = await graph(`/debug_token?input_token=${encodeURIComponent(creds.accessToken)}`, `${appId}|${appSecret}`)
      const d = (dbg.body.data ?? null) as null | {
        is_valid?: boolean
        type?: string
        scopes?: string[]
        granular_scopes?: { scope: string; target_ids?: string[] }[]
        expires_at?: number
      }
      if (d) {
        scopes = d.scopes ?? []
        if (d.is_valid && d.expires_at && d.expires_at > 0) {
          findings.push({ level: 'problem', text: `This token expires on ${new Date(d.expires_at * 1000).toISOString().slice(0, 10)}. Set the signup configuration in Meta to the "System user access token" type and reconnect once so it never expires.` })
        }
        findings.push({ level: d.is_valid ? 'ok' : 'problem', text: d.is_valid ? `Token is valid (${d.type ?? 'unknown type'}).` : 'The saved Meta token is no longer valid. Generate a new system-user token and save it in the admin console.' })
        const mgmt = scopes.includes('whatsapp_business_management')
        findings.push({ level: mgmt ? 'ok' : 'problem', text: mgmt ? 'Token has whatsapp_business_management.' : 'Token is missing whatsapp_business_management. Generate it again with that permission ticked.' })
        findings.push({ level: scopes.includes('whatsapp_business_messaging') ? 'ok' : 'problem', text: scopes.includes('whatsapp_business_messaging') ? 'Token has whatsapp_business_messaging.' : 'Token is missing whatsapp_business_messaging.' })
        const g = d.granular_scopes?.find((x) => x.scope === 'whatsapp_business_management')
        if (g?.target_ids) {
          wabaGranted = g.target_ids.includes(wabaId)
          findings.push({
            level: wabaGranted ? 'ok' : 'problem',
            text: wabaGranted
              ? 'This WhatsApp account is one of the accounts the token can manage.'
              : 'This WhatsApp account is NOT among the accounts the token can manage. In Meta Business Settings > System users, assign it to the system user with full control (or reconnect the number).',
          })
        }
      } else {
        findings.push({ level: 'info', text: 'Meta would not describe the token (debug_token failed).' })
      }
    }

    // 2. Can it read this account's templates (the same access template creation needs)?
    const tpl = await graph(`/${wabaId}/message_templates?limit=1`, creds.accessToken)
    findings.push({
      level: tpl.ok ? 'ok' : 'problem',
      text: tpl.ok ? 'Can read this account’s templates.' : `Cannot read this account’s templates: ${tpl.body.error?.message ?? `HTTP ${tpl.status}`}${tpl.body.error?.code ? ` (code ${tpl.body.error.code})` : ''}.`,
    })

    // 2b. Can it WRITE? Really try: create a tiny throwaway utility template, then delete it. Reports WhatsApp's exact
    // answer (code / subcode / trace id), for the saved sign-up access and, when different, the platform token.
    const tryCreate = async (label: string, token: string, kind: 'utility' | 'authentication' = 'utility') => {
      const name = `ogadesk_probe_${Date.now().toString(36)}`
      const r = await graph(`/${wabaId}/message_templates`, token, {
        name,
        language: 'en_US',
        category: kind === 'authentication' ? 'AUTHENTICATION' : 'UTILITY',
        components:
          kind === 'authentication'
            ? [
                { type: 'BODY', add_security_recommendation: true },
                { type: 'FOOTER', code_expiration_minutes: 10 },
                { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }] },
              ]
            : [{ type: 'BODY', text: 'This is a connection test.' }],
      })
      const e = r.body.error as { message?: string; code?: number; error_subcode?: number; fbtrace_id?: string; error_user_msg?: string } | undefined
      if (r.ok) {
        await fetch(`${BASE}/${wabaId}/message_templates?name=${encodeURIComponent(name)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
        findings.push({ level: 'ok', text: `${label}: created a test ${kind} template and removed it. Creating templates works.` })
      } else {
        findings.push({
          level: 'problem',
          text: kind === 'authentication' && (e?.error_subcode === 2388185 || /permission to create message template/i.test(e?.message ?? ''))
            ? `${label}: WhatsApp has not enabled verification-code templates on this account yet (usually needs a verified business in Meta Business Settings). Normal templates are fine. (trace ${e?.fbtrace_id ?? '-'})`
            : `${label}: WhatsApp refused a ${kind} template. "${e?.error_user_msg ?? e?.message ?? `HTTP ${r.status}`}" (code ${e?.code ?? '-'}, subcode ${e?.error_subcode ?? '-'}, trace ${e?.fbtrace_id ?? '-'}).`,
        })
      }
    }
    const hasSignupToken = config.mode === 'shared' && Boolean(config.waba_access_token)
    await tryCreate(hasSignupToken ? 'Saved sign-up access' : 'Access in use', creds.accessToken)
    await tryCreate(hasSignupToken ? 'Saved sign-up access' : 'Access in use', creds.accessToken, 'authentication')
    if (hasSignupToken) {
      try {
        const platform = await resolveWhatsAppCredentialsAsync({ ...config, waba_access_token: null })
        if (platform.accessToken !== creds.accessToken) await tryCreate('Platform token', platform.accessToken)
      } catch {
        /* no platform token configured */
      }
    }

    // 3. Does the account itself answer?
    const waba = await graph(`/${wabaId}?fields=id,name`, creds.accessToken)
    findings.push({
      level: waba.ok ? 'ok' : 'problem',
      text: waba.ok ? `WhatsApp account found: ${String(waba.body.name ?? wabaId)}.` : `Cannot open this WhatsApp account: ${waba.body.error?.message ?? `HTTP ${waba.status}`}.`,
    })

    findings.push({ level: 'info', text: `Connection type: ${config.mode}${config.signup_type ? `, ${config.signup_type}` : ''}.` })
    return NextResponse.json({ ok: findings.every((f) => f.level !== 'problem'), findings, scopes, wabaGranted })
  } catch (err) {
    return toErrorResponse(err)
  }
}
