'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { buttonVariants } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useAiResults } from '@/components/agents/ai-results'
import { summarizeResults } from '@/lib/ai/results'
import { Skeleton } from './skeleton'

/** Dashboard card: chats the AI resolved by itself in the last 30 days. Admins only (others see nothing). */
export function AiResultsCard() {
  const t = useTranslations('Dashboard.overview.aiResults')
  const { results, loading } = useAiResults(30)

  if (!loading && !results) return null
  const totals = results ? summarizeResults(results.agents, results.minutes_per_chat) : null

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
        <CardAction>
          <Link href="/agents" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            {t('link')}
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent>
        {!totals ? (
          <Skeleton className="h-24 w-full" />
        ) : totals.handled === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <dl className="grid grid-cols-3 gap-2 text-center">
            <div>
              <dd className="text-2xl font-semibold text-foreground tabular-nums">{totals.resolved}</dd>
              <dt className="text-xs text-muted-foreground">{t('resolved')}</dt>
            </div>
            <div>
              <dd className="text-2xl font-semibold text-foreground tabular-nums">
                {totals.resolutionRate === null ? '–' : `${totals.resolutionRate}%`}
              </dd>
              <dt className="text-xs text-muted-foreground">{t('rate')}</dt>
            </div>
            <div>
              <dd className="text-2xl font-semibold text-foreground tabular-nums">{totals.hoursSaved}</dd>
              <dt className="text-xs text-muted-foreground">{t('hours')}</dt>
            </div>
          </dl>
        )}
      </CardContent>
    </Card>
  )
}
