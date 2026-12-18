'use client'

import { useCallback } from 'react'

import { useAuth } from '@/hooks/use-auth'
import { isFeatureEnabled, type FeatureId } from '@/lib/features/use-cases'

/** Whether the workspace's use cases AND channels both show a feature. */
export function useFeatureGate(): (feature: FeatureId | undefined) => boolean {
  const { useCases, channels } = useAuth()
  return useCallback((feature) => isFeatureEnabled(feature, useCases, channels), [useCases, channels])
}
