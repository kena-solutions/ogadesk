'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Mail, MessageSquareText } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { BuyCreditsDialog } from '@/components/billing/buy-credits-dialog'
import { BarChart } from '@/components/tremor/bar-chart'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useAuth } from '@/hooks/use-auth'
import { bucketDate, browserTimeZone, type OverviewRange } from '@/lib/dashboard/overview'
import { isFeatureEnabled } from '@/lib/features/use-cases'
import { cn } from '@/lib/utils'
import { EmptyState } from './empty-state'
import { Skeleton } from './skeleton'

type Channel = 'sms' | 'email'

/** What GET /api/dashboard/messaging returns. */
interface Messaging {
  days: number
  stats: {
    sources: { campaigns: number; api: number; replies: number; smtp: number }
    daily: { day: string; count: number }[]
    results: { delivered: number; failed: number; opened: number; clicked: number }
    latest: { id: string; name: string; status: string; at: string; sent: number; delivered: number; failed: number } | null
  }
  transactional: {
    sent: number
    delivered: number
    failed: number
    recent: { id: string; to: string; template: string | null; status: 'sent' | 'delivered' | 'failed'; at: string }[]
  } | null
  sms?: { balance: number; free: number; claimable: number }
  email?: { today: number; month: number; bought: number; daily: number | null; monthly: number | null; connected: boolean }
}

const LOW_SMS_BALANCE = 50

/** Dashboard card for SMS or email: what is left to send with, what was sent, and how campaigns did. */
export function MessagingCard({ channel, days }: { channel: Channel; days: OverviewRange }) {
  const t = useTranslations('Dashboard.overview.messaging')
  const format = useFormatter()
  const { canEditSettings, isOwner, useCases, channels } = useAuth()
  const [data, setData] = useState<Messaging | null>(null)
  const [failed, setFailed] = useState(false)
  const [buying, setBuying] = useState(false)
  const [claiming, setClaiming] = useState(false)

  const load = useCallback(
    () =>
      fetch(`/api/dashboard/messaging?channel=${channel}&days=${days}&tz=${encodeURIComponent(browserTimeZone())}`, { cache: 'no-store' })
        .then((r) => (r.ok ? (r.json() as Promise<Messaging>) : null))
        .catch(() => null)
        .then((d) => {
          setData(d)
          setFailed(!d)
        }),
    [channel, days],
  )
  useEffect(() => {
    void load()
  }, [load])

  async function claim() {
    setClaiming(true)
    const res = await fetch('/api/account/sms', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) }).catch(() => null)
    const body = (await res?.json().catch(() => null)) as { granted?: number } | null
    if (res?.ok) {
      toast.success(t('claimed', { count: body?.granted ?? 0 }))
      await load()
    } else toast.error(t('claimFailed'))
    setClaiming(false)
  }

  // A period change keeps the old card out of sight until the new numbers arrive.
  const current = data?.days === days ? data : null
  const n = (v: number) => format.number(v)
  const campaignsOn = isFeatureEnabled(channel === 'sms' ? 'action.smsCampaign' : 'action.emailCampaign', useCases, channels)
  const Icon = channel === 'sms' ? MessageSquareText : Mail
  const txnOn = isFeatureEnabled('widget.transactionalSends', useCases, channels)

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>{t(`title_${channel}`)}</CardTitle>
        <CardDescription>{days === 1 ? t('today') : t('lastDays', { days })}</CardDescription>
        <CardAction>
          <Link href={`/settings?tab=${channel}`} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            {t('manage')}
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed && !current ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <p className="text-sm text-muted-foreground">{t('loadFailed')}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              {t('retry')}
            </Button>
          </div>
        ) : !current ? (
          <Skeleton className="h-56 w-full" />
        ) : (
          renderBody(current)
        )}
      </CardContent>
      <BuyCreditsDialog kind={channel} open={buying} onOpenChange={setBuying} />
    </Card>
  )

  function renderBody(data: Messaging) {
    const { sources, daily, results, latest } = data.stats
    const total = sources.campaigns + sources.api + sources.replies + sources.smtp
    const sentLabel = t('sent')
    const txn = txnOn && data.transactional?.recent.length ? data.transactional : null
    const parts = (
      [
        ['campaigns', sources.campaigns],
        ['api', sources.api],
        ['replies', sources.replies],
        ['smtp', sources.smtp],
      ] as const
    ).filter(([, count]) => count > 0)

    // What is left: SMS credits, or the plan's emails (this month, else today) plus bought ones.
    let left: string
    let detail: string
    let low = false
    if (data.sms) {
      left = n(data.sms.balance)
      detail = t('smsFree', { count: n(data.sms.free) })
      low = data.sms.balance < LOW_SMS_BALANCE
    } else {
      const e = data.email!
      const planLeft = e.monthly !== null ? Math.max(0, e.monthly - e.month) : e.daily !== null ? Math.max(0, e.daily - e.today) : null
      left = planLeft === null ? t('unlimited') : n(planLeft + e.bought)
      detail = planLeft === null ? t('emailSentMonth', { count: n(e.month) }) : t('emailSplit', { plan: n(planLeft), bought: n(e.bought) })
      if (e.daily !== null) detail += ` · ${t('emailToday', { used: n(e.today), max: n(e.daily) })}`
      low = planLeft !== null && planLeft + e.bought === 0
    }

    return (
      <>
        <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border p-3', low ? 'border-yellow-500/30 bg-yellow-500/10' : 'bg-muted/40')}>
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-semibold text-foreground tabular-nums">{left}</p>
            <p className="text-xs text-muted-foreground">
              {t(`left_${channel}`)} · {detail}
            </p>
          </div>
          {isOwner && (data.sms?.claimable ?? 0) > 0 ? (
            <Button size="sm" disabled={claiming} onClick={() => void claim()}>
              {claiming ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('claim', { count: n(data.sms!.claimable) })}
            </Button>
          ) : null}
          {canEditSettings ? (
            <Button variant={low ? 'default' : 'outline'} size="sm" onClick={() => setBuying(true)}>
              {t('topUp')}
            </Button>
          ) : null}
        </div>

        {total === 0 ? (
          <div className="space-y-2">
            <EmptyState
              icon={Icon}
              title={t('empty')}
              hint={data.email && !data.email.connected ? t('connectHint') : undefined}
              className="min-h-28"
            />
            {data.email && !data.email.connected && canEditSettings ? (
              <Link href="/settings?tab=email" className={buttonVariants({ variant: 'outline', size: 'sm', className: 'w-full' })}>
                {t('connect')}
              </Link>
            ) : null}
          </div>
        ) : (
          <div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-lg font-semibold text-foreground tabular-nums">{n(total)}</span>
              <span className="text-xs text-muted-foreground">
                {sentLabel}
                {parts.map(([source, count]) => ` · ${t(`source_${source}`)} ${n(count)}`).join('')}
              </span>
            </div>
            {data.days > 1 ? (
              <BarChart
                className="mt-2 h-28"
                data={daily.map((d) => ({
                  label: format.dateTime(bucketDate(d.day), { day: 'numeric', month: 'short' }),
                  [sentLabel]: d.count,
                }))}
                index="label"
                categories={[sentLabel]}
                colors={['teal']}
                showLegend={false}
                showYAxis={false}
                startEndOnly
                valueFormatter={(v) => n(v)}
              />
            ) : null}
          </div>
        )}

        {sources.campaigns + results.failed > 0 ? (
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">{t('results')}</p>
            <dl className={cn('grid gap-0.5 overflow-hidden rounded-lg text-xs', channel === 'email' ? 'grid-cols-4' : 'grid-cols-2')}>
              {[
                ['delivered', results.delivered],
                ['failed', results.failed],
                ...(channel === 'email' ? ([['opened', results.opened], ['clicked', results.clicked]] as const) : []),
              ].map(([key, value]) => (
                <div key={key} className="bg-muted/60 px-2 py-1.5">
                  <dd className="text-sm font-semibold text-foreground tabular-nums">{n(value as number)}</dd>
                  <dt className="text-muted-foreground">{t(key as 'delivered')}</dt>
                </div>
              ))}
            </dl>
          </div>
        ) : null}

        {txn ? (
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">{t('txnResults')}</p>
            <dl className="grid grid-cols-3 gap-0.5 overflow-hidden rounded-lg text-xs">
              {(
                [
                  ['status_sent', txn.sent],
                  ['delivered', txn.delivered],
                  ['failed', txn.failed],
                ] as const
              ).map(([key, value]) => (
                <div key={key} className="bg-muted/60 px-2 py-1.5">
                  <dd className="text-sm font-semibold text-foreground tabular-nums">{n(value)}</dd>
                  <dt className="text-muted-foreground">{t(key)}</dt>
                </div>
              ))}
            </dl>
            <p className="mt-3 mb-1 text-xs font-medium text-muted-foreground">{t('txnRecent')}</p>
            <ul className="divide-y divide-border">
              {txn.recent.map((send) => (
                <li key={send.id} className="flex items-center justify-between gap-3 py-1.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-foreground" dir="ltr">
                      {send.to}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {send.template ?? t('deletedTemplate')} · {format.dateTime(new Date(send.at), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 text-xs',
                      send.status === 'failed' ? 'text-destructive' : send.status === 'delivered' ? 'text-primary' : 'text-muted-foreground',
                    )}
                  >
                    {t(`status_${send.status}`)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {campaignsOn && latest ? (
          <Link href={`/broadcasts/${channel}/${latest.id}`} className="block border-t border-border pt-3 text-sm hover:opacity-90">
            <p className="text-xs text-muted-foreground">{t('latest')}</p>
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate font-medium text-foreground">{latest.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {format.dateTime(new Date(latest.at), { day: 'numeric', month: 'short' })}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('latestResult', { sent: n(latest.sent), delivered: n(latest.delivered), failed: n(latest.failed) })}
            </p>
          </Link>
        ) : null}
      </>
    )
  }
}
