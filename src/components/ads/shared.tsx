'use client'

// Pieces the Ads tab's three screens share: loading, money, status and channel badges, the number tiles.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'

import { api } from '@/components/settings/integrations-panel'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { AdsConnectionState } from '@/lib/ads/queries'
import type { Rated, Rating } from '@/lib/ads/rate'
import type { CampaignStatus } from '@/lib/ads/types'

export const money = (v: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(v)
  } catch {
    return v.toLocaleString()
  }
}
export const optionalMoney = (v: number | null, currency: string) => (v === null ? '—' : money(v, currency))
export const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })

/** GET `url` into state. `reload` asks again and keeps what is on screen meanwhile. */
export function useAdsData<T>(url: string) {
  const [state, setState] = useState<{ url: string; data: T | null; error: string | null }>({ url, data: null, error: null })
  const asked = useRef(0)
  const reload = useCallback(() => {
    // An older answer arriving late (the date range was changed meanwhile) is dropped.
    const ask = ++asked.current
    return api<T>(url, { cache: 'no-store' })
      .then((data) => {
        if (ask === asked.current) setState({ url, data, error: null })
      })
      .catch((e) => {
        if (ask === asked.current) setState((s) => ({ url, data: s.url === url ? s.data : null, error: e instanceof Error ? e.message : 'error' }))
      })
  }, [url])
  useEffect(() => {
    void reload()
  }, [reload])
  // While a new address loads, what the old one returned stays on screen.
  return { data: state.data, error: state.url === url ? state.error : null, reload }
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useTranslations('Ads')
  return (
    <div className="flex h-64 flex-col items-center justify-center gap-2 text-center">
      <p className="text-sm font-medium">{t('loadError')}</p>
      <p className="text-destructive max-w-md text-sm">{message}</p>
      <Button variant="outline" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  )
}

const pill = 'inline-flex w-fit items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap'

const STATUS_STYLE: Record<CampaignStatus, string> = {
  live: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  paused: 'border-border bg-muted text-muted-foreground',
  ended: 'border-border text-muted-foreground',
  issue: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
}

export function StatusBadge({ status }: { status: CampaignStatus }) {
  const t = useTranslations('Ads.status')
  return <span className={cn(pill, STATUS_STYLE[status])}>{t(status)}</span>
}

const RATING_STYLE: Record<Rating, string> = {
  scale: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  keep: 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  watch: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  stop: 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300',
  unknown: 'border-border text-muted-foreground',
}

export function RatingBadge({ rating }: { rating: Rating }) {
  const t = useTranslations('Ads.rating')
  return <span className={cn(pill, RATING_STYLE[rating])}>{t(rating)}</span>
}

/** Why a campaign got its rating, in one sentence. */
export function RatingReason({ rated, currency, className }: { rated: Rated; currency: string; className?: string }) {
  const t = useTranslations('Ads.reasons')
  const values = { ...rated.values } as Record<string, string | number>
  for (const k of ['spend', 'usual']) if (k in rated.values) values[k] = money(rated.values[k], currency)
  return <p className={cn('text-muted-foreground text-xs', className)}>{t(rated.reason, values)}</p>
}

export function NetworkBadge({ network }: { network: AdsConnectionState['network'] }) {
  return <span className={cn(pill, network === 'meta' ? 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300' : 'border-border bg-muted')}>{network === 'meta' ? 'Meta' : 'TikTok'}</span>
}

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-card rounded-xl border p-4">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tabular-nums" title={value}>
        {value}
      </p>
      {hint ? <p className="text-muted-foreground mt-0.5 text-xs">{hint}</p> : null}
    </div>
  )
}

export function Spinner() {
  return <div className="bg-muted/40 h-64 animate-pulse rounded-2xl border" aria-busy="true" />
}
