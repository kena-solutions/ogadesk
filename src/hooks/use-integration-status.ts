'use client'

import { useEffect, useState } from 'react'

import { useAuth } from '@/hooks/use-auth'
import { isFeatureEnabled } from '@/lib/features/use-cases'

/**
 * Which integration-driven filters to offer: Appointment needs a connected Google Calendar, Payment a connected Paystack, and
 * the workspace must have the "integration actions" use cases switched on (same audience as the inbox buttons).
 */
export function useIntegrationStatus(): { calendar: boolean; payments: boolean } {
  const { useCases } = useAuth()
  const allowed = isFeatureEnabled('action.integrationActions', useCases)
  const [state, setState] = useState({ calendar: false, payments: false })
  useEffect(() => {
    if (!allowed) return
    let cancelled = false
    fetch('/api/integrations/summary')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { calendar?: boolean; payments?: boolean } | null) => {
        if (!cancelled && j) setState({ calendar: !!j.calendar, payments: !!j.payments })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [allowed])
  return allowed ? state : { calendar: false, payments: false }
}
