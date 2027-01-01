'use client'

// One campaign: its numbers and the ads inside it.

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { ImageIcon } from 'lucide-react'

import { HeaderBack } from '@/components/layout/header-back'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { AdsConnectionState } from '@/lib/ads/queries'
import type { CampaignItem, Results } from '@/lib/ads/report'
import type { PlatformAd } from '@/lib/ads/types'
import { AskAi } from './ask-ai'
import { SwitchControls } from './switch-controls'
import { day, LoadError, money, NetworkBadge, optionalMoney, RatingBadge, RatingReason, Spinner, Stat, StatusBadge, useAdsData } from './shared'

interface DetailResponse {
  campaign: CampaignItem
  ads: (PlatformAd & Results)[]
  adsError: string | null
  connections: AdsConnectionState[]
}

export function CampaignDetail({ id }: { id: string }) {
  const t = useTranslations('Ads')
  const router = useRouter()
  const { data, error, reload } = useAdsData<DetailResponse>(`/api/ads/campaigns/${id}`)
  const [now] = useState(() => Date.now())

  if (error && !data) return <LoadError message={error} onRetry={() => void reload()} />
  if (!data) return <Spinner />
  const { campaign: c, ads } = data
  const dates = [c.startsAt ? t('detail.started', { date: day(c.startsAt) }) : null, c.endsAt ? t(Date.parse(c.endsAt) < now ? 'detail.ended' : 'detail.ends', { date: day(c.endsAt) }) : null].filter(Boolean).join(' · ')

  return (
    <div className="space-y-6">
      <HeaderBack href="/ads" label={t('title')} />
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{c.name}</h1>
            <NetworkBadge network={c.network} />
            <StatusBadge status={c.status} />
            <RatingBadge rating={c.rated.rating} />
          </div>
          {dates ? <p className="text-muted-foreground mt-1 text-sm">{dates}</p> : null}
          <RatingReason rated={c.rated} currency={c.currency} className="mt-1" />
        </div>
        <AskAi ids={[c.id]} range="all" />
        <SwitchControls items={[c]} connections={data.connections} onDone={() => void reload()} />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('cols.spent')} value={money(c.spend, c.currency)} />
        <Stat label={t('cols.leads')} value={String(c.leads)} />
        <Stat label={t('cols.sales')} value={String(c.sales)} hint={c.revenue > 0 ? money(c.revenue, c.currency) : undefined} />
        <Stat label={t('cols.costPerLead')} value={optionalMoney(c.costPerLead, c.currency)} />
      </div>

      <h2 className="text-lg font-semibold">{t('detail.adsTitle')}</h2>
      {data.adsError ? (
        <p className="text-destructive text-sm">{t('detail.adsFailed', { reason: data.adsError })}</p>
      ) : ads.length === 0 ? (
        <p className="text-muted-foreground rounded-xl border p-8 text-center text-sm">{t('detail.noAds')}</p>
      ) : (
        <div className="rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('cols.ad')}</TableHead>
                <TableHead className="text-right">{t('cols.spent')}</TableHead>
                <TableHead className="text-right">{t('cols.clicks')}</TableHead>
                <TableHead className="text-right">{t('cols.leads')}</TableHead>
                <TableHead className="text-right">{t('cols.sales')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ads.map((a) => (
                <TableRow key={a.ad_id} className="cursor-pointer" onClick={() => router.push(`/ads/${c.id}/${a.ad_id}`)}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      {a.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={a.image} alt="" className="size-10 shrink-0 rounded-md object-cover" referrerPolicy="no-referrer" />
                      ) : (
                        <span className="bg-muted flex size-10 shrink-0 items-center justify-center rounded-md">
                          <ImageIcon className="text-muted-foreground size-4" />
                        </span>
                      )}
                      <div className="min-w-0 space-y-1">
                        <Link href={`/ads/${c.id}/${a.ad_id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                          {a.name}
                        </Link>
                        <div>
                          <StatusBadge status={a.status} />
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{money(a.spend, c.currency)}</TableCell>
                  <TableCell className="text-right tabular-nums">{a.clicks.toLocaleString()}</TableCell>
                  <TableCell className="text-right tabular-nums">{a.leads}</TableCell>
                  <TableCell className="text-right tabular-nums">{a.sales}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
