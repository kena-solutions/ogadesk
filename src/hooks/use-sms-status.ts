'use client'

import { useCallback, useEffect, useSyncExternalStore } from 'react'

import { useAuth } from '@/hooks/use-auth'
import { refreshSmsStatus, smsStatusIsStale, snapshotSmsStatus, subscribeSmsStatus, type SmsStatus } from '@/lib/channels/sms/status-store'

/**
 * SMS status for this workspace: null until the first answer (or the saved one from this tab) is known.
 * One shared request serves every screen; `refresh` asks again (after a claim or a purchase).
 */
export function useSmsStatus(enabled = true): { status: SmsStatus | null; refresh: () => Promise<SmsStatus> } {
  const { accountId } = useAuth()
  const id = accountId ?? ''
  const status = useSyncExternalStore(
    subscribeSmsStatus,
    () => (id ? snapshotSmsStatus(id) : null),
    () => null,
  )
  useEffect(() => {
    if (enabled && id && smsStatusIsStale(id)) void refreshSmsStatus(id)
  }, [enabled, id])
  const refresh = useCallback(() => refreshSmsStatus(id), [id])
  return { status, refresh }
}
