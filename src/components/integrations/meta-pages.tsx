'use client'

// The Meta Ads card once signed in: the Page → ad account pairs, and the dialog to choose them.

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2, Plus, RefreshCw, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, type Integration } from '@/components/settings/integrations-panel'
import { META_SCOPES, type AdAccount } from '@/lib/ads/connect'
import type { AdLink } from '@/lib/ads/links'

interface MetaConfig {
  accounts?: AdAccount[]
  pages?: { id: string; name: string }[]
  permissions?: string[]
  token_expires_at?: string | null
}

const WEEK_MS = 7 * 86_400_000
const warning = 'rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100'

const accountLabel = (a: { name: string; currency: string | null }) => (a.currency ? `${a.name} · ${a.currency}` : a.name)

export function MetaPages({ row, onReconnect, onChange }: { row: Integration; onReconnect: () => void; onChange: () => void }) {
  const t = useTranslations('Integrations.ads.meta')
  const tAds = useTranslations('Integrations.ads')
  const cfg = (row.config ?? {}) as MetaConfig
  const accounts = cfg.accounts ?? []
  const pages = cfg.pages ?? []
  const missing = cfg.permissions ? META_SCOPES.filter((s) => !cfg.permissions!.includes(s)) : []
  const [now] = useState(() => Date.now())
  const expiresAt = cfg.token_expires_at ? new Date(cfg.token_expires_at) : null
  const expiring = row.status === 'connected' && expiresAt && expiresAt.getTime() - now < WEEK_MS

  const [links, setLinks] = useState<AdLink[] | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)

  const pageCount = pages.length
  const integrationId = row.id
  const load = useCallback(
    (openWhenEmpty: boolean) =>
      api<{ links: AdLink[] }>(`/api/integrations/${integrationId}/ads`)
        .then((r) => {
          setLinks(r.links)
          if (openWhenEmpty && r.links.length === 0 && pageCount > 0) setChoosing(true)
        })
        .catch(() => setLinks([])),
    [integrationId, pageCount, setChoosing],
  )

  useEffect(() => {
    void load(true)
  }, [load])

  const post = async (body: Record<string, unknown>) => {
    setBusy(true)
    try {
      const r = await api<{ ok: boolean; rows?: number; error?: string }>(`/api/integrations/${row.id}/ads`, { method: 'POST', body: JSON.stringify(body) })
      if (r.ok) toast.success(tAds('synced', { count: r.rows ?? 0 }))
      else toast.error(r.error || tAds('syncFailed'))
      return true
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tAds('syncFailed'))
      return false
    } finally {
      setBusy(false)
      await load(false)
      onChange()
    }
  }

  const remove = (pageId: string) =>
    void post({ action: 'links', links: (links ?? []).filter((l) => l.page_id !== pageId).map(({ page_id, ad_account_id }) => ({ page_id, ad_account_id })) })

  return (
    <div className="space-y-4">
      {missing.length > 0 ? (
        <div className={`${warning} space-y-2`}>
          <p>{t('missing', { permissions: missing.join(', ') })}</p>
          <Button size="sm" variant="outline" onClick={onReconnect}>
            {t('connectAgain')}
          </Button>
        </div>
      ) : null}
      {pages.length === 0 ? <p className={warning}>{t('noPages')}</p> : null}
      {expiring ? <p className={warning}>{t('expires', { date: expiresAt.toLocaleDateString(undefined, { dateStyle: 'medium' }) })}</p> : null}

      {!links ? (
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      ) : links.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('none')}</p>
      ) : (
        <ul className="divide-border divide-y rounded-lg border text-sm">
          {links.map((l) => (
            <li key={l.page_id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{l.page_name}</p>
                <p className="text-muted-foreground truncate text-xs">{accountLabel({ name: l.ad_account_name, currency: l.currency })}</p>
                {l.last_error ? <p className="text-destructive mt-0.5 text-xs">{l.last_error}</p> : null}
              </div>
              <Button size="icon" variant="ghost" disabled={busy} aria-label={t('remove', { page: l.page_name })} onClick={() => remove(l.page_id)}>
                <X className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <p className="text-muted-foreground text-xs">
        {row.last_ok_at ? tAds('lastSynced', { time: new Date(row.last_ok_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) }) : tAds('neverSynced')}
      </p>

      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !links || pages.length === 0 || accounts.length === 0} onClick={() => setChoosing(true)}>
          <Plus className="size-4" />
          {links?.length ? t('editPages') : t('addPage')}
        </Button>
        <Button variant="outline" disabled={busy || !links?.length} onClick={() => void post({ action: 'sync' })}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          {tAds('syncNow')}
        </Button>
        <Button variant="outline" disabled={busy} onClick={onReconnect}>
          {tAds('reconnect')}
        </Button>
      </div>

      {cfg.permissions?.length ? (
        <div className="space-y-1.5 border-t pt-3">
          <p className="text-muted-foreground text-xs font-medium">{t('permissions')}</p>
          <div className="flex flex-wrap gap-1.5">
            {cfg.permissions
              .filter((p) => META_SCOPES.includes(p))
              .map((p) => (
                <Badge key={p} variant="secondary" className="font-mono">
                  {p}
                </Badge>
              ))}
          </div>
        </div>
      ) : null}

      {choosing && links ? (
        <ChoosePages
          pages={pages}
          accounts={accounts}
          links={links}
          busy={busy}
          onClose={() => setChoosing(false)}
          onSave={(next) => void post({ action: 'links', links: next }).then((ok) => ok && setChoosing(false))}
        />
      ) : null}
    </div>
  )
}

function ChoosePages({
  pages,
  accounts,
  links,
  busy,
  onClose,
  onSave,
}: {
  pages: { id: string; name: string }[]
  accounts: AdAccount[]
  links: AdLink[]
  busy: boolean
  onClose: () => void
  onSave: (links: { page_id: string; ad_account_id: string }[]) => void
}) {
  const t = useTranslations('Integrations.ads.meta')
  // Page id -> chosen ad account ('' = ticked, not chosen yet). A missing key = not ticked.
  const [picked, setPicked] = useState<Record<string, string>>(() => Object.fromEntries(links.map((l) => [l.page_id, l.ad_account_id])))
  const chosen = Object.entries(picked)
  const incomplete = chosen.some(([, account]) => !account)

  const toggle = (pageId: string, on: boolean) =>
    setPicked((p) => {
      const next = { ...p }
      if (on) next[pageId] = accounts.length === 1 ? accounts[0].id : ''
      else delete next[pageId]
      return next
    })

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('chooseTitle')}</DialogTitle>
          <DialogDescription>{t('chooseHelp')}</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[55vh] space-y-2 overflow-y-auto">
          {pages.map((p) => {
            const on = p.id in picked
            return (
              <li key={p.id} className="space-y-2 rounded-lg border p-3 text-sm">
                <label className="flex cursor-pointer items-center gap-3">
                  <Checkbox checked={on} disabled={busy} onCheckedChange={(v) => toggle(p.id, Boolean(v))} />
                  <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                </label>
                {on ? (
                  <select
                    aria-label={t('accountFor', { page: p.name })}
                    disabled={busy}
                    value={picked[p.id]}
                    onChange={(e) => setPicked((x) => ({ ...x, [p.id]: e.target.value }))}
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  >
                    <option value="">{t('pickAccount')}</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {accountLabel(a)}
                      </option>
                    ))}
                  </select>
                ) : null}
              </li>
            )
          })}
        </ul>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button disabled={busy || incomplete || (chosen.length === 0 && links.length === 0)} onClick={() => onSave(chosen.map(([page_id, ad_account_id]) => ({ page_id, ad_account_id })))}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
