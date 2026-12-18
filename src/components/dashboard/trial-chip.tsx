'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Hourglass } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { cn } from '@/lib/utils'

interface TrialInfo {
  planName: string
  endsAt: string
  daysLeft: number
  isDefault: boolean
}

/**
 * "Pro trial · 12 days left" next to the WhatsApp health chip. Says "(default)" when no plan was chosen on the pricing
 * page and the default trial applied, so it is never a surprise. Red in the last 3 days. Renders nothing when the
 * workspace is not on a free trial.
 */
export function TrialChip() {
  const t = useTranslations('Dashboard.overview.trial')
  const format = useFormatter()
  const [trial, setTrial] = useState<TrialInfo | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/account/trial')
      .then((res) => (res.ok ? (res.json() as Promise<{ trial?: TrialInfo | null }>) : null))
      .then((body) => {
        if (!cancelled && body?.trial) setTrial(body.trial)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  if (!trial) return null
  const date = format.dateTime(new Date(trial.endsAt), { dateStyle: 'medium' })
  const values = { plan: trial.planName, days: trial.daysLeft }
  return (
    <Link
      href="/settings?tab=billing"
      title={t(trial.isDefault ? 'titleDefault' : 'titleChosen', { date })}
      className={cn(
        'inline-flex h-8 max-w-full items-center gap-2 rounded-lg border bg-card px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        trial.daysLeft <= 3
          ? 'border-status-critical/40 text-status-critical hover:bg-status-critical/10'
          : 'border-border text-muted-foreground hover:text-foreground',
      )}
    >
      <Hourglass className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{t(trial.isDefault ? 'chipDefault' : 'chip', values)}</span>
    </Link>
  )
}
