// POST /api/whatsapp/connections/[id]/diagnose - ask Meta what OgaDesk's token can actually do on this number's
// WhatsApp account, and say it in plain words. Admin only. Read-only on Meta (no template is created). Never returns
// a token.

import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { metaValue } from '@/lib/platform-config'
import { resolveWhatsAppConfig, resolveWabaCredentialsAsync, NoConnectionError } from '@/lib/whatsapp/resolve-config'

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

    // 2b. Can it WRITE? Send a template with no components, which Meta always rejects as invalid. The permission check
    // runs first, so "invalid parameter" (100) means we are allowed to create templates and a permission error (10 /
    // 200) means we are not. Nothing is created.
    const probe = await graph(`/${wabaId}/message_templates`, creds.accessToken, {
      name: 'ogadesk_permission_probe',
      language: 'en_US',
      category: 'UTILITY',
      components: [],
    })
    const pc = probe.body.error?.code
    const pmsg = probe.body.error?.message ?? ''
    // Code 100 also means "this object does not exist / cannot be loaded": the token cannot see the account at all.
    const cannotSee = /does not exist|cannot be loaded|missing permissions|unsupported (get|post) request/i.test(pmsg)
    if (probe.ok || (pc === 100 && !cannotSee)) {
      findings.push({ level: 'ok', text: 'Allowed to create templates on this account.' })
    } else if (cannotSee) {
      findings.push({
        level: 'problem',
        text:
          'Cannot create templates: this token cannot see this WhatsApp account at all. In Meta Business Settings > Users > System users > open the OgaDesk system user > Add assets > WhatsApp accounts > choose this account > turn on Manage > Save. If the account is not in the list, connect the number again with "Connect a number".',
      })
    } else if (pc === 10 || pc === 200 || /permission/i.test(pmsg)) {
      findings.push({
        level: 'problem',
        text:
          'NOT allowed to create templates on this account (read works, write does not). Fix: Meta Business Settings > Users > System users > open the OgaDesk system user > Add assets > WhatsApp accounts > choose this account > turn on Manage WhatsApp business account (full control) > Save. Then press Try again.',
      })
    } else {
      findings.push({ level: 'info', text: `Could not test creating templates: ${pmsg || `HTTP ${probe.status}`}.` })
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
