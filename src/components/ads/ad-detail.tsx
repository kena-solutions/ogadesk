'use client'

// One ad: what it says and shows, its numbers by day, and the people who came from it.

import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { ImageIcon } from 'lucide-react'

import { HeaderBack } from '@/components/layout/header-back'
import { BarChart } from '@/components/tremor/bar-chart'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { AdsConnectionState } from '@/lib/ads/queries'
import type { Results } from '@/lib/ads/report'
import type { AdDay, PlatformAd } from '@/lib/ads/types'
import { SwitchControls } from './switch-controls'
import { day, LoadError, money, NetworkBadge, optionalMoney, Spinner, Stat, StatusBadge, useAdsData } from './shared'

interface AdResponse {
  campaign: { id: string; name: string; network: 'meta' | 'tiktok'; currency: string }
  ad: PlatformAd & Results
  daily: AdDay[]
  people: { id: string; name: string | null; phone: string | null; createdAt: string; sales: number; revenue: number }[]
  connections: AdsConnectionState[]
}

export function AdDetail({ campaignId, adId }: { campaignId: string; adId: string }) {
  const t = useTranslations('Ads')
  const locale = useLocale()
  const { data, error, reload } = useAdsData<AdResponse>(`/api/ads/campaigns/${campaignId}/ads/${adId}`)

  if (error && !data) return <LoadError message={error} onRetry={() => void reload()} />
  if (!data) return <Spinner />
  const { ad, campaign, daily, people } = data
  const spent = t('cols.spent')
  const chart = daily.map((d) => ({ day: new Date(`${d.day}T00:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: '2-digit' }), [spent]: d.spend }))

  return (
    <div className="space-y-6">
      <HeaderBack href={`/ads/${campaign.id}`} label={campaign.name} />
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{ad.name}</h1>
            <NetworkBadge network={campaign.network} />
            <StatusBadge status={ad.status} />
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            <Link href={`/ads/${campaign.id}`} className="hover:underline">
              {campaign.name}
            </Link>
            {ad.created_at ? ` · ${t('ad.created', { date: day(ad.created_at) })}` : ''}
          </p>
        </div>
        <SwitchControls items={[{ id: campaign.id, name: ad.name, network: campaign.network, switchedOn: ad.switched_on, status: ad.status }]} adId={ad.ad_id} connections={data.connections} onDone={() => void reload()} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="bg-card h-fit overflow-hidden rounded-xl border">
          {ad.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ad.image} alt="" className="max-h-96 w-full object-contain" referrerPolicy="no-referrer" />
          ) : (
            <div className="bg-muted text-muted-foreground flex h-40 flex-col items-center justify-center gap-2 text-xs">
              <ImageIcon className="size-6" />
              {t('ad.noPreview')}
            </div>
          )}
          {ad.title || ad.text ? (
            <div className="space-y-2 p-4">
              {ad.title ? <p className="font-semibold">{ad.title}</p> : null}
              {ad.text ? <p className="text-sm whitespace-pre-line">{ad.text}</p> : null}
            </div>
          ) : null}
        </div>

        <div className="grid h-fit grid-cols-2 gap-3 xl:grid-cols-3">
          <Stat label={t('cols.spent')} value={money(ad.spend, campaign.currency)} />
          <Stat label={t('stats.impressions')} value={ad.impressions.toLocaleString()} />
          <Stat label={t('cols.clicks')} value={ad.clicks.toLocaleString()} />
          <Stat label={t('stats.ctr')} value={ad.impressions > 0 ? `${((ad.clicks / ad.impressions) * 100).toFixed(2)}%` : '—'} />
          <Stat label={t('stats.cpc')} value={ad.clicks > 0 ? money(ad.spend / ad.clicks, campaign.currency) : '—'} />
          <Stat label={t('cols.costPerLead')} value={optionalMoney(ad.costPerLead, campaign.currency)} />
          <Stat label={t('cols.leads')} value={String(ad.leads)} />
          <Stat label={t('cols.sales')} value={String(ad.sales)} />
          <Stat label={t('stats.revenue')} value={ad.revenue > 0 ? money(ad.revenue, campaign.currency) : '—'} />
        </div>
      </div>

      <div className="bg-card rounded-xl border p-4">
        <h2 className="mb-3 text-sm font-semibold">{t('ad.daily')}</h2>
        {chart.length === 0 ? (
          <p className="text-muted-foreground py-8 text-center text-sm">{t('ad.noDaily')}</p>
        ) : (
          <BarChart data={chart} index="day" categories={[spent]} colors={['emerald']} valueFormatter={(v) => money(v, campaign.currency)} showLegend={false} yAxisWidth={80} className="h-56" />
        )}
      </div>

      <h2 className="text-lg font-semibold">{t('ad.people')}</h2>
      {people.length === 0 ? (
        <p className="text-muted-foreground rounded-xl border p-8 text-center text-sm">{t('ad.noPeople')}</p>
      ) : (
        <div className="rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('cols.person')}</TableHead>
                <TableHead>{t('cols.cameOn')}</TableHead>
                <TableHead className="text-right">{t('cols.sales')}</TableHead>
                <TableHead className="text-right">{t('stats.revenue')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <Link href={`/contacts?open=${p.id}`} className="font-medium hover:underline">
                      {p.name || p.phone || '—'}
                    </Link>
                  </TableCell>
                  <TableCell>{day(p.createdAt)}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.sales}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.revenue > 0 ? money(p.revenue, campaign.currency) : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-muted-foreground text-xs">{t('attribution')}</p>
    </div>
  )
}
