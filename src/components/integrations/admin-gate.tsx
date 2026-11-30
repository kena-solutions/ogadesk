'use client'

// Admin-only gate for the Integrations pages. Unlike RequireRole it never shows the "admins only" message while the
// profile is still loading (that flashed for every admin); it shows `shell` instead, then the page or the message.

import { useTranslations } from 'next-intl'

import { useAuth } from '@/hooks/use-auth'
import { hasMinRole } from '@/lib/auth/roles'

export function AdminGate({ shell, children }: { shell: React.ReactNode; children: React.ReactNode }) {
  const t = useTranslations('Integrations')
  const { profileLoading, accountRole } = useAuth()
  if (profileLoading) return <>{shell}</>
  if (!accountRole || !hasMinRole(accountRole, 'admin')) return <p className="text-muted-foreground text-sm">{t('adminOnly')}</p>
  return <>{children}</>
}
