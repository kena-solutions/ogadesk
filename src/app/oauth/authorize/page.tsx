import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'

import { AssistantAvatar } from '@/components/assistant/avatar'
import { getCurrentAccount, UnauthorizedError } from '@/lib/auth/account'
import { assertFeature } from '@/lib/billing/entitlements'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { availablePresets, consentScopes } from '@/lib/oauth/consent'
import { isValidChallenge } from '@/lib/oauth/pkce'
import { redirectLabel, redirectMatches } from '@/lib/oauth/redirect'

// The screen an AI app (Claude, ChatGPT, Cursor...) sends you to: sign in, see what it is asking for, approve or cancel.
export const metadata: Metadata = { title: 'Connect an AI app', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

type SP = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getTranslations('OauthConnect')
  const sp = await searchParams
  const clientId = one(sp.client_id), redirectUri = one(sp.redirect_uri), state = one(sp.state), challenge = one(sp.code_challenge)

  const shell = (children: React.ReactNode) => (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border bg-card p-6 shadow-sm">{children}</div>
    </main>
  )
  const problem = (message: string) => shell(<><h1 className="text-lg font-semibold">{t('errorTitle')}</h1><p className="mt-2 text-sm text-muted-foreground">{message}</p></>)

  // Never redirect to an address we cannot vouch for: show the problem here instead.
  if (one(sp.response_type) !== 'code' || one(sp.code_challenge_method) !== 'S256' || !isValidChallenge(challenge)) return problem(t('badRequest'))
  const db = supabaseAdmin()
  const { data: client } = clientId ? await db.from('oauth_clients').select('name, redirect_uris').eq('client_id', clientId).maybeSingle() : { data: null }
  const c = client as { name: string; redirect_uris: string[] } | null
  if (!c || !redirectMatches(c.redirect_uris, redirectUri)) return problem(t('unknownApp'))

  let ctx
  try {
    ctx = await getCurrentAccount()
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      const qs = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : v === undefined ? [] : [[k, v]])) as string[][])
      redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${qs.toString()}`)}`)
    }
    throw e
  }

  const included = await Promise.all([assertFeature(ctx.supabase, ctx.accountId, 'mcp'), assertFeature(ctx.supabase, ctx.accountId, 'public_api')]).then(() => true, () => false)
  if (!included) {
    return shell(<>
      <h1 className="text-lg font-semibold">{t('planTitle')}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t('planBody', { app: c.name })}</p>
      <Link href="/settings?tab=billing" className="mt-4 inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">{t('upgrade')}</Link>
    </>)
  }

  const presets = availablePresets(ctx.role)
  const hidden = { client_id: clientId, redirect_uri: redirectUri, state, code_challenge: challenge }
  return shell(
    <form method="post" action="/api/oauth/authorize" className="space-y-5">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="flex items-center gap-3">
        <AssistantAvatar className="size-10" />
        <div>
          <h1 className="text-lg font-semibold leading-tight">{t('title', { app: c.name })}</h1>
          <p className="text-xs text-muted-foreground">{t('via', { host: redirectLabel(redirectUri) })}</p>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{t('intro', { app: c.name, workspace: ctx.account.name })}</p>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{t('accessLabel')}</legend>
        {presets.map((p, i) => (
          <label key={p} className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" name="scope_preset" value={p} defaultChecked={i === Math.min(1, presets.length - 1)} className="mt-1" />
            <span>
              <span className="block text-sm font-medium">{t(`preset.${p}`)}</span>
              <span className="block text-xs text-muted-foreground">{t(`presetBody.${p}`, { count: consentScopes(p, ctx.role).length })}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-muted-foreground">{t('note')}</p>
      <div className="flex gap-2">
        <button type="submit" name="decision" value="allow" className="inline-flex h-9 flex-1 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">{t('allow')}</button>
        <button type="submit" name="decision" value="deny" className="inline-flex h-9 flex-1 items-center justify-center rounded-lg border px-4 text-sm font-medium">{t('deny')}</button>
      </div>
    </form>,
  )
}
