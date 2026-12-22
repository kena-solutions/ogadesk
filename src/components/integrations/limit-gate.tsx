'use client'

// The plan's integrations limit, shown up front: a "1/3" tag on the catalog, and a notice that greys out Connect on an
// integration's page when the workspace has no room left. Every connected integration counts, whatever its kind.

import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Usage } from '@/components/settings/integrations-panel'

const SUPPORT_MAIL = 'mailto:support@ogadesk.com?subject=Integration%20limit'

/** Has a limit and has used all of it. */
export const isFull = (usage: Pick<Usage, 'used' | 'limit'> | null | undefined) => !!usage && usage.limit !== null && usage.used >= usage.limit

/** Upgrade when a higher plan has room, otherwise contact support (already on the best plan). */
export function UpgradeOrSupport({ usage, size = 'sm' }: { usage: Usage; size?: 'sm' | 'default' }) {
  const t = useTranslations('Integrations.limit')
  return usage.can_upgrade === false ? (
    <Button size={size} variant="outline" render={<a href={SUPPORT_MAIL} />}>
      {t('contactSupport')}
    </Button>
  ) : (
    <Button size={size} render={<Link href="/settings?tab=billing" />}>
      {t('upgrade')}
    </Button>
  )
}

/** "Integrations 1/3" beside Request integration; once full it turns amber and offers Upgrade or Contact support. */
export function UsageTag({ usage }: { usage: Usage | null | undefined }) {
  const t = useTranslations('Integrations.limit')
  if (!usage || usage.limit === null) return null
  const full = isFull(usage)
  return (
    <div className="flex items-center gap-2">
      <span
        title={t('tagHelp', { plan: usage.plan })}
        className={cn(
          'inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium',
          full ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100' : 'text-muted-foreground',
        )}
      >
        {t('tag')}
        <span className="font-mono">
          {usage.used}/{usage.limit}
        </span>
      </span>
      {full ? <UpgradeOrSupport usage={usage} size="default" /> : null}
    </div>
  )
}

/**
 * For a Connect button that starts a NEW connection: `blocked` when the workspace is full, and a notice that says why and
 * what to do. Reconnecting something already connected never calls this.
 */
export function LimitNotice({ usage }: { usage: Usage | null | undefined }) {
  const t = useTranslations('Integrations.limit')
  if (!usage || !isFull(usage)) return null
  return (
    <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
      <p>{t('notice', { plan: usage.plan, limit: usage.limit ?? 0 })}</p>
      <div className="flex flex-wrap gap-2">
        <UpgradeOrSupport usage={usage} />
        <Button size="sm" variant="outline" render={<Link href="/integrations" />}>
          {t('disconnectOther')}
        </Button>
      </div>
    </div>
  )
}
