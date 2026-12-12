'use client'

// Meta Ads / TikTok Ads on the integration detail page: sign in, pick the ad account, sync now, and the spend report.

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { api, type Integration } from '@/components/settings/integrations-panel'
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

export function AdsConnection({ network, name, row, platformOk, report, onChange }: { network: 'meta' | 'tiktok'; name: string; row: Integration | undefined; platformOk: boolean; report: AdsReport | null; onChange: () => void }) {
  const t = useTranslations('Integrations.ads')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const cfg = (row?.config ?? {}) as { accounts?: AdAccount[]; ad_account_id?: string | null }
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

  const disconnect = async () => {
    if (!row) return
    if (!confirm) {
      setConfirm(true)
      setTimeout(() => setConfirm(false), 4000)
      return
    }
    setBusy(true)
    try {
      await api(`/api/integrations/${row.id}`, { method: 'DELETE' })
      toast.success(t('disconnected'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('syncFailed'))
    } finally {
      setBusy(false)
      setConfirm(false)
      onChange()
    }
  }

  const connectButton = (label: string) => (
    <Button disabled={!platformOk} onClick={() => (window.location.href = `/api/integrations/ads/${network}/start`)}>
      {label}
    </Button>
  )

  return (
    <div className="space-y-4">
      {!platformOk ? <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">{t('notConfigured', { name })}</p> : null}

      {!row ? (
        connectButton(t('connect', { name }))
      ) : (
        <div className="space-y-4">
          {row.status === 'needs_reauth' || row.status === 'error' ? (
            <div className="space-y-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm dark:border-red-900 dark:bg-red-950/30">
              <p>{row.status === 'needs_reauth' ? t('needsReauth') : row.last_error}</p>
              {connectButton(t('reconnect'))}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="ads-account" className="text-sm font-medium">
              {t('reportAccount')}
            </label>
            <select
              id="ads-account"
              disabled={busy}
              value={cfg.ad_account_id ?? ''}
              onChange={(e) => e.target.value && void post({ action: 'select', ad_account_id: e.target.value })}
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
            >
              <option value="">{t('pickAccount')}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.currency ? ` · ${a.currency}` : ''}
                </option>
              ))}
            </select>
          </div>

          <p className="text-muted-foreground text-xs">
            {row.last_ok_at ? t('lastSynced', { time: new Date(row.last_ok_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) }) : t('neverSynced')}
          </p>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy || !cfg.ad_account_id} onClick={() => void post({ action: 'sync' })}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              {t('syncNow')}
            </Button>
            <Button variant="ghost" className="text-destructive" disabled={busy} onClick={() => void disconnect()}>
              {confirm ? t('confirmDisconnect') : t('disconnect')}
            </Button>
          </div>
        </div>
      )}

      {row ? <SpendReport network={network} report={report} /> : null}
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
