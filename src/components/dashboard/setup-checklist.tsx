'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useAuth } from '@/hooks/use-auth'
import { setupSteps, wantsDeveloperSteps, type OverviewSetup } from '@/lib/dashboard/overview'
import { isFeatureEnabled } from '@/lib/features/use-cases'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

const docsKey = (accountId: string) => `ogadesk:setup-docs-opened:${accountId}`

/**
 * API key and docs state for the developer steps. Docs have no server-side trace, so the click is
 * remembered in this browser. `ready` is false until both are known.
 */
function useDeveloperSetup(accountId: string | null, wanted: boolean) {
  const [state, setState] = useState<{ accountId: string; hasApiKey: boolean; docsOpened: boolean } | null>(null)

  useEffect(() => {
    if (!wanted || !accountId) return
    let cancelled = false
    void createClient()
      .from('api_keys')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .is('revoked_at', null)
      .then(({ count }) => {
        if (cancelled) return
        let docsOpened = false
        try {
          docsOpened = window.localStorage.getItem(docsKey(accountId)) === '1'
        } catch {
          /* storage blocked: the tick lasts for this visit only */
        }
        setState({ accountId, hasApiKey: (count ?? 0) > 0, docsOpened })
      })
    return () => {
      cancelled = true
    }
  }, [accountId, wanted])

  const current = state && state.accountId === accountId ? state : null
  const openDocs = () => {
    if (!current) return
    try {
      window.localStorage.setItem(docsKey(current.accountId), '1')
    } catch {
      /* see above */
    }
    setState({ ...current, docsOpened: true })
  }

  return {
    ready: !wanted || current !== null,
    developer: { hasApiKey: current?.hasApiKey ?? false, docsOpened: current?.docsOpened ?? false },
    openDocs,
  }
}

export function SetupChecklist({ setup }: { setup: OverviewSetup }) {
  const t = useTranslations('Dashboard.overview.setup')
  const { accountId, useCases, channels } = useAuth()
  const { ready, developer, openDocs } = useDeveloperSetup(accountId, wantsDeveloperSteps(useCases ?? []))
  const steps = setupSteps(setup, useCases ?? [], developer, channels)
  // Developer-only workspaces have no inbox: the card sits above their dashboard and leaves once finished.
  const generic = isFeatureEnabled('setup.generic', useCases)
  if (!ready || (!generic && steps.every((s) => s.done))) return null
  const done = steps.filter((s) => s.done).length
  const nextId = steps.find((s) => !s.done)?.id

  return (
    <div className={cn('grid gap-4', generic && 'lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]')}>
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('progress', { done, total: steps.length })}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1">
          <div
            className="mb-3 h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={done}
            aria-label={t('progress', { done, total: steps.length })}
          >
            <div className="h-full rounded-full bg-status-good" style={{ width: `${(done / steps.length) * 100}%` }} />
          </div>
          <ol className="divide-y divide-border">
            {steps.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <span
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full border',
                    s.done ? 'border-status-good bg-status-good text-white' : 'border-border',
                  )}
                >
                  {s.done ? <Check className="size-3.5" aria-hidden /> : null}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn('text-sm font-medium', s.done ? 'text-muted-foreground line-through' : 'text-foreground')}>
                    {t(`steps.${s.id}.title`)}
                    <span className="sr-only"> {s.done ? t('doneLabel') : t('todoLabel')}</span>
                  </p>
                  {!s.done ? <p className="text-xs text-muted-foreground">{t(`steps.${s.id}.description`)}</p> : null}
                </div>
                {!s.done ? (
                  <Link
                    href={s.href}
                    {...(s.id === 'apiDocs'
                      ? { target: '_blank', rel: 'noopener noreferrer', onClick: openDocs, onAuxClick: openDocs }
                      : {})}
                    className={buttonVariants({ variant: s.id === nextId ? 'default' : 'outline', size: 'sm' })}
                  >
                    {t(`steps.${s.id}.action`)}
                  </Link>
                ) : null}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
      {generic ? (
        <Card className="justify-center">
          <CardContent className="py-8 text-center">
            <p className="text-sm font-semibold text-foreground">{t('previewTitle')}</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{t('previewHint')}</p>
            <Link href="/inbox" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-4')}>
              {t('previewAction')}
            </Link>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
