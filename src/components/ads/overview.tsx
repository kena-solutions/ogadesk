'use client'

// The Ads tab: what was spent and what it brought, every campaign of the connected ad accounts, and the connections.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2, Megaphone, RefreshCw, Search } from 'lucide-react'

import { api } from '@/components/settings/integrations-panel'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/hooks/use-auth'
import type { AdsConnectionState, AdsRange } from '@/lib/ads/queries'
import type { AdsTotals, CampaignItem } from '@/lib/ads/report'
import type { CampaignStatus } from '@/lib/ads/types'
import { AskAi, useCanAskAi } from './ask-ai'
import { SwitchControls, useCanSwitch } from './switch-controls'
import { day, LoadError, money, NetworkBadge, optionalMoney, RatingBadge, RatingReason, Spinner, Stat, StatusBadge, useAdsData } from './shared'

interface ListResponse {
  campaigns: CampaignItem[]
  totals: AdsTotals[]
  connections: AdsConnectionState[]
}

const STATUSES: ('all' | CampaignStatus)[] = ['all', 'live', 'paused', 'ended', 'issue']
const INTEGRATION = { meta: { href: '/integrations/meta_ads', name: 'Meta Ads' }, tiktok: { href: '/integrations/tiktok_ads', name: 'TikTok Ads' } }

export function AdsOverview() {
  const t = useTranslations('Ads')
  const router = useRouter()
  const { canEditSettings } = useAuth()
  const [tab, setTab] = useState<'overview' | 'connections'>('overview')
  const [range, setRange] = useState<AdsRange>('all')
  const [status, setStatus] = useState<'all' | CampaignStatus>('all')
  const [query, setQuery] = useState('')
  const { data, error, reload } = useAdsData<ListResponse>(`/api/ads/campaigns?range=${range}`)
  const [syncing, setSyncing] = useState(false)
  const canSwitch = useCanSwitch()
  const canAsk = useCanAskAi()
  const canTick = canSwitch || canAsk
  const [ticked, setTicked] = useState<Set<string>>(() => new Set())

  const ready = useMemo(() => (data?.connections ?? []).filter((c) => c.ready), [data])

  const sync = useCallback(async () => {
    setSyncing(true)
    let failed = false
    for (const c of ready) {
      try {
        const r = await api<{ ok: boolean; error?: string }>(`/api/integrations/${c.id}/ads`, { method: 'POST', body: JSON.stringify({ action: 'sync' }) })
        if (!r.ok) {
          failed = true
          toast.error(r.error || t('syncFailed'))
        }
      } catch (e) {
        failed = true
        toast.error(e instanceof Error ? e.message : t('syncFailed'))
      }
    }
    await reload()
    setSyncing(false)
    if (!failed) toast.success(t('synced'))
  }, [ready, reload, t])

  // A connection that has never listed its campaigns does so as the tab opens, instead of waiting for the hourly run.
  const autoSynced = useRef(false)
  useEffect(() => {
    if (autoSynced.current || !data || !canEditSettings || data.campaigns.length > 0 || ready.length === 0 || range !== 'all') return
    autoSynced.current = true
    void sync()
  }, [data, canEditSettings, ready, range, sync])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (data?.campaigns ?? []).filter((c) => (status === 'all' || c.status === status) && (!q || c.name.toLowerCase().includes(q)))
  }, [data, status, query])

  // Only what is on screen can be acted on: a filtered-out tick does not count.
  const chosen = shown.filter((c) => ticked.has(c.id))
  const tick = (ids: string[], on: boolean) =>
    setTicked((s) => {
      const next = new Set(s)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })

  const lastSynced = data?.connections.map((c) => c.lastSyncedAt).filter((x): x is string => !!x).sort().at(-1)
  const errors = (data?.connections ?? []).filter((c) => c.error)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">{t('title')}</h1>
          <p className="text-muted-foreground text-sm">{t('subtitle')}</p>
        </div>
        {canEditSettings && ready.length > 0 ? (
          <Button variant="outline" disabled={syncing} onClick={() => void sync()}>
            {syncing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {t('sync')}
          </Button>
        ) : null}
      </div>

      <div role="tablist" className="flex gap-6 border-b text-sm">
        {(['overview', 'connections'] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 pb-2 font-medium ${tab === k ? 'border-primary text-foreground' : 'text-muted-foreground border-transparent'}`}>
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>

      {error && !data ? (
        <LoadError message={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Spinner />
      ) : tab === 'connections' ? (
        <Connections connections={data.connections} />
      ) : data.connections.length === 0 ? (
        <Empty text={t('empty.notConnected')} action={{ href: '/integrations', label: t('empty.connect') }} />
      ) : ready.length === 0 && data.campaigns.length === 0 ? (
        <Empty text={t('empty.notReady')} action={{ href: INTEGRATION[data.connections[0].network].href, label: t('empty.choose') }} />
      ) : (
        <>
          {errors.map((c) => (
            <p key={c.id} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
              {INTEGRATION[c.network].name}: {c.error}{' '}
              <Link href={INTEGRATION[c.network].href} className="font-medium underline">
                {t('connections.manage')}
              </Link>
            </p>
          ))}

          {(data.totals.length ? data.totals : [null]).map((total) => (
            <div key={total?.currency ?? 'none'} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label={t('cols.spent')} value={total ? money(total.spend, total.currency) : '—'} />
              <Stat label={t('cols.leads')} value={String(total?.leads ?? 0)} />
              <Stat label={t('cols.sales')} value={String(total?.sales ?? 0)} hint={total && total.revenue > 0 ? money(total.revenue, total.currency) : undefined} />
              <Stat label={t('cols.return')} value={total?.return ? t('returnValue', { value: total.return }) : '—'} />
            </div>
          ))}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="pl-8" />
            </div>
            <SegmentedControl noTruncate className="w-auto" aria-label={t('cols.status')} value={status} onChange={setStatus} options={STATUSES.filter((s) => s !== 'issue' || data.campaigns.some((c) => c.status === 'issue')).map((s) => ({ value: s, label: s === 'all' ? t('filterAll') : t(`status.${s}`) }))} />
            <SegmentedControl noTruncate className="w-auto" aria-label={t('rangeLabel')} value={range} onChange={setRange} options={[{ value: 'all', label: t('range.all') }, { value: '30d', label: t('range.30d') }]} />
          </div>

          {chosen.length > 0 ? (
            <div className="bg-muted/40 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
              <span className="text-sm font-medium">{t('actions.selected', { count: chosen.length })}</span>
              <AskAi ids={chosen.map((c) => c.id)} range={range} />
              <SwitchControls
                items={chosen}
                connections={data.connections}
                onDone={() => {
                  setTicked(new Set())
                  void reload()
                }}
              />
            </div>
          ) : null}

          {shown.length === 0 ? (
            <p className="text-muted-foreground rounded-xl border p-8 text-center text-sm">{syncing ? <Loader2 className="mx-auto size-5 animate-spin" /> : data.campaigns.length ? t('empty.noMatch') : t('empty.none')}</p>
          ) : (
            <div className="rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    {canTick ? (
                      <TableHead className="w-10">
                        <Checkbox aria-label={t('actions.selectAll')} checked={chosen.length === shown.length} onCheckedChange={(v) => tick(shown.map((c) => c.id), Boolean(v))} />
                      </TableHead>
                    ) : null}
                    <TableHead>{t('cols.campaign')}</TableHead>
                    <TableHead>{t('cols.channel')}</TableHead>
                    <TableHead className="text-right">{t('cols.spent')}</TableHead>
                    <TableHead className="text-right">{t('cols.leads')}</TableHead>
                    <TableHead className="text-right">{t('cols.sales')}</TableHead>
                    <TableHead className="text-right">{t('cols.costPerLead')}</TableHead>
                    <TableHead className="text-right">{t('cols.return')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((c) => (
                    <TableRow key={c.id} className="cursor-pointer" onClick={() => router.push(`/ads/${c.id}`)}>
                      {canTick ? (
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <Checkbox aria-label={t('actions.select', { name: c.name })} checked={ticked.has(c.id)} onCheckedChange={(v) => tick([c.id], Boolean(v))} />
                        </TableCell>
                      ) : null}
                      <TableCell>
                        <Link href={`/ads/${c.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                          {c.name}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <StatusBadge status={c.status} />
                          <RatingBadge rating={c.rated.rating} />
                          {c.endsAt ? <span className="text-muted-foreground text-xs">{day(c.endsAt)}</span> : null}
                        </div>
                        <RatingReason rated={c.rated} currency={c.currency} className="mt-1 max-w-sm whitespace-normal" />
                      </TableCell>
                      <TableCell>
                        <NetworkBadge network={c.network} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(c.spend, c.currency)}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.leads}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.sales}</TableCell>
                      <TableCell className="text-right tabular-nums">{optionalMoney(c.costPerLead, c.currency)}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.return ? t('returnValue', { value: c.return }) : '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <p className="text-muted-foreground text-xs">
            {t('attribution')}
            {lastSynced ? ` ${t('lastSynced', { time: new Date(lastSynced).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) })}` : ''}
          </p>
        </>
      )}
    </div>
  )
}

function Empty({ text, action }: { text: string; action: { href: string; label: string } }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border p-10 text-center">
      <Megaphone className="text-muted-foreground size-8" />
      <p className="text-muted-foreground max-w-sm text-sm">{text}</p>
      <Button render={<Link href={action.href} />}>{action.label}</Button>
    </div>
  )
}

function Connections({ connections }: { connections: AdsConnectionState[] }) {
  const t = useTranslations('Ads.connections')
  return (
    <ul className="divide-border max-w-2xl divide-y rounded-xl border">
      {(['meta', 'tiktok'] as const).map((network) => {
        const c = connections.find((x) => x.network === network)
        return (
          <li key={network} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{INTEGRATION[network].name}</p>
              <p className="text-muted-foreground truncate text-xs">{!c ? t('notConnected') : c.status === 'needs_reauth' ? t('needsReconnect') : t('connected')}</p>
            </div>
            <Button variant="outline" size="sm" render={<Link href={INTEGRATION[network].href} />}>
              {c ? t('manage') : t('connect')}
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
