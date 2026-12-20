// Shared by the scheduled / repeating broadcast routes.

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { ScheduleError } from '@/lib/broadcasts/manage'
import { FeatureLockedError, PlanLimitError } from '@/lib/billing/entitlements'

export function scheduleErrorResponse(err: unknown): NextResponse {
  if (err instanceof ScheduleError) return NextResponse.json({ error: err.code, code: err.code }, { status: err.status })
  if (err instanceof FeatureLockedError) return NextResponse.json({ error: err.message, code: 'feature_locked', upgrade: true }, { status: 402 })
  if (err instanceof PlanLimitError) {
    return NextResponse.json({ error: err.message, code: 'plan_limit', limit_key: err.limitKey, limit: err.limit }, { status: 402 })
  }
  return toErrorResponse(err)
}
