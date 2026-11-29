// GET /api/account/connected-apps: AI apps (Claude, ChatGPT, Cursor...) connected to this workspace through "Sign in & approve".
// Admins see everyone's; anyone else sees their own.
import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { canManageMembers } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const db = supabaseAdmin()
    let q = db.from('oauth_grants').select('id, client_id, user_id, scopes, created_at').eq('account_id', ctx.accountId).is('revoked_at', null).order('created_at', { ascending: false })
    if (!canManageMembers(ctx.role)) q = q.eq('user_id', ctx.userId)
    const { data: grants } = await q
    const rows = (grants ?? []) as Array<{ id: string; client_id: string; user_id: string; scopes: string[]; created_at: string }>
    const clientIds = [...new Set(rows.map((g) => g.client_id))]
    const userIds = [...new Set(rows.map((g) => g.user_id))]
    const grantIds = rows.map((g) => g.id)
    const [clients, people, used] = await Promise.all([
      clientIds.length ? db.from('oauth_clients').select('client_id, name').in('client_id', clientIds) : { data: [] },
      userIds.length ? db.from('profiles').select('id, full_name, email').in('id', userIds) : { data: [] },
      grantIds.length ? db.from('api_keys').select('oauth_grant_id, last_used_at').in('oauth_grant_id', grantIds).not('last_used_at', 'is', null).order('last_used_at', { ascending: false }) : { data: [] },
    ])
    const name = new Map(((clients.data ?? []) as Array<{ client_id: string; name: string }>).map((c) => [c.client_id, c.name]))
    const who = new Map(((people.data ?? []) as Array<{ id: string; full_name: string | null; email: string }>).map((p) => [p.id, p.full_name || p.email]))
    const last = new Map<string, string>()
    for (const k of (used.data ?? []) as Array<{ oauth_grant_id: string; last_used_at: string }>) if (!last.has(k.oauth_grant_id)) last.set(k.oauth_grant_id, k.last_used_at)
    return NextResponse.json({
      apps: rows.map((g) => ({ id: g.id, name: name.get(g.client_id) ?? 'AI app', person: who.get(g.user_id) ?? '', mine: g.user_id === ctx.userId, access: g.scopes.length, connected_at: g.created_at, last_used_at: last.get(g.id) ?? null })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
