'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { summarizeHealth, type NumberHealth, type QualityRating } from '@/lib/whatsapp/phone-health'
import { cn } from '@/lib/utils'

const DOT_CLASS = {
  GREEN: 'bg-status-good',
  YELLOW: 'bg-status-warning',
  RED: 'bg-status-critical',
  UNKNOWN: 'bg-muted-foreground/60',
} as const

const CHIP =
  'inline-flex h-8 max-w-full items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

function dotOf(n: Pick<NumberHealth, 'state' | 'quality'>): string {
  return n.state === 'connected' ? DOT_CLASS[n.quality ?? 'UNKNOWN'] : n.state === 'disconnected' ? DOT_CLASS.RED : DOT_CLASS.UNKNOWN
}

export function WhatsAppHealthChip() {
  const t = useTranslations('Dashboard.overview.health')
  const format = useFormatter()
  const [numbers, setNumbers] = useState<NumberHealth[] | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/whatsapp/health')
      .then((res) => (res.ok ? (res.json() as Promise<{ numbers?: NumberHealth[] }>) : null))
      .then((body) => {
        if (!cancelled && body?.numbers) setNumbers(body.numbers)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  if (!numbers) return null

  const limitText = (n: NumberHealth) =>
    n.limit?.kind === 'unlimited'
      ? t('unlimited')
      : n.limit
        ? t('perDay', { count: format.number(n.limit.perDay, { notation: 'compact' }) })
        : null

  // "+234 812 721 6323 · Quality: high · 250/day", or why there is nothing to show.
  const detail = (n: NumberHealth) =>
    n.state === 'disconnected'
      ? t('disconnected')
      : n.state === 'unavailable'
        ? t('unavailable')
        : [n.displayPhoneNumber, t(`quality.${n.quality ?? 'UNKNOWN'}`), limitText(n)].filter(Boolean).join(' · ')

  const summary = summarizeHealth(numbers)

  // Nothing connected, or a single number: exactly the chip this has always been.
  if (numbers.length <= 1 || summary.state === 'none') {
    const only = numbers[0]
    const label = !only || summary.state === 'none' ? t('disconnected') : detail(only)
    const dot = !only || summary.state === 'none' ? DOT_CLASS.RED : dotOf(only)
    return (
      <Link href="/settings?tab=whatsapp" title={t('title')} className={CHIP}>
        <span className={cn('size-2 shrink-0 rounded-full', dot)} aria-hidden />
        <span className="truncate">{label}</span>
      </Link>
    )
  }

  // Several numbers: one summary chip, each number's health in the popover.
  const status =
    summary.state === 'attention'
      ? t('needsAttention', { count: summary.attention })
      : summary.state === 'unknown'
        ? t('couldntCheck', { count: summary.unavailable })
        : t('allHealthy')
  const worst: QualityRating = summary.state === 'attention' || summary.state === 'ok' ? summary.worst : 'UNKNOWN'

  return (
    <Popover>
      <PopoverTrigger render={<button type="button" title={t('title')} className={CHIP} />}>
        <span className={cn('size-2 shrink-0 rounded-full', DOT_CLASS[worst])} aria-hidden />
        <span className="truncate">{[t('numbers', { count: summary.connected }), status].join(' · ')}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-1.5rem))] p-0">
        <div className="border-b border-border px-3 py-2 text-sm font-medium text-popover-foreground">{t('listTitle')}</div>
        <ul className="divide-y divide-border">
          {numbers.map((n) => (
            <li key={n.id} className="flex items-start gap-2 px-3 py-2.5">
              <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', dotOf(n))} aria-hidden />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-popover-foreground">{n.name}</p>
                <p className="text-xs text-muted-foreground">{detail(n)}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="border-t border-border px-3 py-2">
          <Link href="/settings?tab=whatsapp" className="text-xs font-medium text-primary hover:underline">
            {t('manage')}
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  )
}
