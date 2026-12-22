'use client'

import { useEffect } from 'react'

import { useAuth } from '@/hooks/use-auth'
import { identifyUser, resetIdentity } from '@/lib/analytics/track'

/**
 * Tells PostHog who is signed in, by id only: the user id, the workspace id and the picked use cases. Never a name,
 * email or phone number. Mounted once inside the signed-in shell; clears the identity when the shell unmounts (sign-out).
 */
export function AnalyticsIdentify() {
  const { user, accountId, useCases } = useAuth()
  const userId = user?.id
  const useCaseKey = useCases.join(',')

  useEffect(() => {
    if (!userId) return
    identifyUser(userId, { account_id: accountId, use_cases: useCaseKey })
  }, [userId, accountId, useCaseKey])

  useEffect(() => () => resetIdentity(), [])
  return null
}
