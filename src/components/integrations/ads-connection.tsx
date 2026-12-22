'use client'

// Meta Ads / TikTok Ads on the integration detail page: sign in, pick the ad account, sync now, and the spend report.

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { api, type Integration, type Usage } from '@/components/settings/integrations-panel'
import { MetaPages } from './meta-pages'
import { isFull, LimitNotice } from './limit-gate'
import { Checkbox } from '@/components/ui/checkbox'
import { selectedAdAccounts } from '@/lib/ads/connection-shared'
import type { CampaignLine, CurrencyTotal } from '@/lib/ads/report'

export interface AdsReport {
  days: number
  campaigns: CampaignLine[]
  totals: CurrencyTotal[]
  syncLog: { id: string; integration_id: string; type: string; status: string; message: string | null; rows_count: number; created_at: string }[]
}

interface AdAccount {
  id: string
  name: string
  currency: string | null
}

const money = (v: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(v)
  } catch {
    return `${v.toLocaleString()} ${currency}`
  }
}

export function AdsConnection({ network, name, row, platformOk, report, usage, onChange }: { network: 'meta' | 'tiktok'; name: string; row: Integration | undefined; platformOk: boolean; report: AdsReport | null; usage?: Usage; onChange: () => void }) {
  const t = useTranslations('Integrations.ads')
  const [busy, setBusy] = useState(false)
  const cfg = (row?.config ?? {}) as { accounts?: AdAccount[]; ad_account_id?: string | null; ad_account_ids?: string[] | null }
  const accounts = cfg.accounts ?? []

  const post = async (body: Record<string, unknown>) => {
    if (!row) return
    setBusy(true)
    try {
      const r = await api<{ ok: boolean; rows?: number; error?: string }>(`/api/integrations/${row.id}/ads`, { method: 'POST', body: JSON.stringify(body) })
      if (r.ok) toast.success(t('synced', { count: r.rows ?? 0 }))
      else toast.error(r.error || t('syncFailed'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('syncFailed'))
    } finally {
      setBusy(false)
      onChange()
    }
  }

  const signIn = () => {
    window.location.href = `/api/integrations/ads/${network}/start`
  }
  // A new connection needs room under the plan's limit; reconnecting an existing one never does.
  const full = !row && isFull(usage)
  const connectButton = (label: string) => (
    <Button disabled={!platformOk || full} onClick={signIn}>
      {label}
    </Button>
  )

  return (
    <div className="space-y-4">
      {!platformOk ? <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">{t('notConfigured', { name })}</p> : null}

      {!row ? (
        <div className="space-y-3">
          <LimitNotice usage={usage} />
          {connectButton(t('connect', { name }))}
        </div>
      ) : (
        <div className="space-y-4">
          {row.status === 'needs_reauth' || row.status === 'error' ? (
            <div className="space-y-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm dark:border-red-900 dark:bg-red-950/30">
              <p>{row.status === 'needs_reauth' ? t('needsReauth') : row.last_error}</p>
              {connectButton(t('reconnect'))}
            </div>
          ) : null}

          {network === 'meta' ? <MetaPages row={row} onReconnect={signIn} onChange={onChange} /> : <>
          <TiktokAccounts accounts={accounts} saved={selectedAdAccounts(cfg)} busy={busy} onSave={(ids) => void post({ action: 'select', ad_account_ids: ids })} />

          <p className="text-muted-foreground text-xs">
            {row.last_ok_at ? t('lastSynced', { time: new Date(row.last_ok_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) }) : t('neverSynced')}
          </p>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy || selectedAdAccounts(cfg).length === 0} onClick={() => void post({ action: 'sync' })}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              {t('syncNow')}
            </Button>
          </div>
          </>}
        </div>
      )}

      {row ? <SpendReport network={network} report={report} /> : null}
    </div>
  )
}

/** TikTok: tick any number of the granted ad accounts; Save and sync applies the choice once. */
function TiktokAccounts({ accounts, saved, busy, onSave }: { accounts: AdAccount[]; saved: string[]; busy: boolean; onSave: (ids: string[]) => void }) {
  const t = useTranslations('Integrations.ads')
  const [picked, setPicked] = useState<string[]>(saved)
  const savedKey = saved.join(',')
  const [seen, setSeen] = useState(savedKey)
  // The saved choice changed underneath (a reload after saving, a reconnect): follow it.
  if (seen !== savedKey) {
    setSeen(savedKey)
    setPicked(saved)
  }
  const all = accounts.length > 0 && picked.length === accounts.length
  const dirty = [...picked].sort().join(',') !== [...saved].sort().join(',')
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)))
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">{t('reportAccounts')}</p>
        {accounts.length > 1 ? (
          <button type="button" disabled={busy} onClick={() => setPicked(all ? [] : accounts.map((a) => a.id))} className="text-primary text-xs font-medium hover:underline">
            {all ? t('clearAll') : t('selectAll')}
          </button>
        ) : null}
      </div>
      <ul className="max-h-72 space-y-2 overflow-y-auto">
        {accounts.map((a) => (
          <li key={a.id} className="rounded-lg border p-3 text-sm">
            <label className="flex cursor-pointer items-center gap-3">
              <Checkbox checked={picked.includes(a.id)} disabled={busy} onCheckedChange={(v) => toggle(a.id, Boolean(v))} />
              <span className="min-w-0 flex-1 truncate font-medium">{a.name}</span>
              <span className="text-muted-foreground font-mono text-xs">{a.name === a.id ? '' : a.id}</span>
              {a.currency ? <span className="text-muted-foreground text-xs">{a.currency}</span> : null}
            </label>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-3">
        <Button disabled={busy || !dirty} onClick={() => onSave(picked)}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('saveAndSync')}
        </Button>
        <span className="text-muted-foreground text-xs">{t('selectedCount', { count: picked.length, total: accounts.length })}</span>
      </div>
    </div>
  )
}

function SpendReport({ network, report }: { network: 'meta' | 'tiktok'; report: AdsReport | null }) {
  const t = useTranslations('Integrations.ads.report')
  const campaigns = (report?.campaigns ?? []).filter((c) => c.network === network)
  if (!report) return null
  const currencies = [...new Set(campaigns.map((c) => c.currency))]
  const totals = report.totals.filter((x) => currencies.includes(x.currency))

  return (
    <div className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-semibold">{t('title', { days: report.days })}</h3>
      {campaigns.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('empty')}</p>
      ) : (
        <>
          {totals.map((x) => (
            <dl key={x.currency} className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-muted-foreground text-xs">{t('spend')}</dt>
                <dd className="font-semibold">{money(x.spend, x.currency)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">{t('clicks')}</dt>
                <dd className="font-semibold">{x.clicks.toLocaleString()}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">{t('conversations')}</dt>
                <dd className="font-semibold">{network === 'meta' ? x.conversations.toLocaleString() : t('none')}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">{t('costPer')}</dt>
                <dd className="font-semibold">{network === 'meta' && x.costPerConversation !== null ? money(x.costPerConversation, x.currency) : t('none')}</dd>
              </div>
            </dl>
          ))}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground text-xs">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">{t('campaign')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('spend')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('conversations')}</th>
                  <th className="py-1.5 pl-3 text-right font-medium">{t('costPer')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {campaigns.slice(0, 25).map((c) => (
                  <tr key={`${c.campaign_id}:${c.currency}`}>
                    <td className="max-w-56 truncate py-1.5 pr-3">{c.name}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{money(c.spend, c.currency)}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{network === 'meta' ? c.conversations : t('none')}</td>
                    <td className="py-1.5 pl-3 text-right font-mono">{network === 'meta' && c.costPerConversation !== null ? money(c.costPerConversation, c.currency) : t('none')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {network === 'tiktok' ? <p className="text-muted-foreground text-xs">{t('tiktokNote')}</p> : null}
        </>
      )}
    </div>
  )
}
