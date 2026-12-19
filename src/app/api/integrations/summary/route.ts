// GET /api/integrations/summary - what the catalog needs to show the built-in (non-`integrations`-table)
// entries as alive: this workspace's live-chat forms (by name) and counts of webhooks and API keys.

import { NextResponse } from 'next/server'

import { getCurrentAccount } from '@/lib/auth/account'
import { isLiveChatForm } from '@/lib/chat/http'
import { integrationError } from '@/lib/integrations/http'
import type { FormRow } from '@/lib/forms/types'

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const [forms, keys, hooks, connected, email] = await Promise.all([
      ctx.supabase.from('forms').select('id, name, kind, status, settings').eq('account_id', ctx.accountId).eq('kind', 'support').is('archived_at', null).order('created_at', { ascending: false }),
      ctx.supabase.from('api_keys').select('id', { count: 'exact', head: true }).eq('account_id', ctx.accountId).is('revoked_at', null),
      ctx.supabase.from('webhook_endpoints').select('id', { count: 'exact', head: true }).eq('account_id', ctx.accountId).is('plan_archived_at', null),
      ctx.supabase.from('integrations').select('kind').eq('account_id', ctx.accountId).eq('status', 'connected').in('kind', ['google_calendar', 'paystack']),
      ctx.supabase.from('email_sending_domains').select('id, domain, sending_allowed, suspended, suspended_reason, last_verification_error').eq('account_id', ctx.accountId).not('postshiba_domain_id', 'is', null).order('created_at', { ascending: true }),
    ])
    // Every support form (live chat or WhatsApp button), newest first; `mode` tells them apart.
    const liveChats = (forms.data ?? []).map((f) => ({
      id: f.id as string,
      name: f.name as string,
      status: f.status as string,
      mode: isLiveChatForm(f as Pick<FormRow, 'kind' | 'settings'>) ? ('live_chat' as const) : ('whatsapp' as const),
    }))
    const kinds = new Set((connected.data ?? []).map((r) => r.kind as string))
    // calendar / payments: a connected Google Calendar / Paystack turns on the Appointment / Payment inbox and contact filters.
    return NextResponse.json({ liveChats, apiKeys: keys.count ?? 0, webhooks: hooks.count ?? 0, calendar: kinds.has('google_calendar'), payments: kinds.has('paystack'), emailDomains: (email.data ?? []).map((d) => ({
      id: d.id as string,
      domain: d.domain as string,
      ready: d.sending_allowed === true,
      suspended: d.suspended === true,
      problem: ((d.suspended ? d.suspended_reason : d.sending_allowed ? null : d.last_verification_error) as string | null) ?? null,
    })) })
  } catch (err) {
    return integrationError(err, 'GET /api/integrations/summary')
  }
}
