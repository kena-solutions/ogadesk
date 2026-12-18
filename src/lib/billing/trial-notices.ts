import type { SupabaseClient } from '@supabase/supabase-js'

import { crmTrack } from '@/lib/crm'
import { queueTrialEmail } from '@/lib/email/queue'

// What happens around the end of a free trial. The daily-ish sweep (POST /api/billing/sweep) calls this:
//   * trials ending within `reminderDays` (the admin's "email daily for the last N days") -> email + in-app
//     notification + CRM event, once a day (stamped by trial_reminded)
//   * trials that just ended (payment_sweep already moved them to the fallback plan, or locked them until they
//     pay, as the admin chose) -> email + in-app notification
// Every step is best effort: a failed email must never stop the sweep or the next account.

type Ended = { accountId: string; planId: string; action?: 'fallback' | 'block'; movedTo?: string }
type Ending = { accountId: string; planId: string; endsAt: string }

const DAY_MS = 86_400_000

async function planNames(db: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const { data } = await db.from('plans').select('id, name').in('id', [...new Set(ids)])
  return new Map(((data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]))
}

/** The owner and admins of the workspace see the in-app notification. */
async function notify(db: SupabaseClient, accountId: string, type: 'trial_started' | 'trial_ending' | 'trial_ended', title: string, body: string) {
  const { data } = await db.from('account_members').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin'])
  const rows = ((data ?? []) as { user_id: string }[]).map((m) => ({ account_id: accountId, user_id: m.user_id, type, title, body }))
  if (rows.length > 0) await db.from('notifications').insert(rows)
}

/**
 * Tell the owner (email) and the workspace's owner and admins (in-app) that a trial has started, and say so when it
 * is the default trial because no plan was chosen. Best effort: never fails the signup.
 */
export async function announceTrialStarted(
  db: SupabaseClient,
  accountId: string,
  trial: { planId: string; planName: string; days: number; endsAt: string; source: 'chosen' | 'default' },
): Promise<void> {
  try {
    const { data } = await db.rpc('trial_checkout_settings')
    const action = (data as { endAction?: 'fallback' | 'block' } | null)?.endAction ?? 'fallback'
    await queueTrialEmail(db, accountId, 'trial_started', trial.planName, trial.endsAt, trial.days, { isDefault: trial.source === 'default', action })
    await notify(
      db,
      accountId,
      'trial_started',
      `Your ${trial.days}-day ${trial.planName} trial has started`,
      trial.source === 'default' ? `No plan was chosen, so the default ${trial.planName} trial was applied. Choose a plan any time.` : 'No card needed. Choose a plan any time.',
    )
  } catch (err) {
    console.error('[trial] started notice failed:', err instanceof Error ? err.message : err)
  }
}

export interface TrialSweepResult {
  reminded: number
  ended: number
}

export async function runTrialNotices(db: SupabaseClient, ended: Ended[], reminderDays: number, now: number = Date.now(), endAction: 'fallback' | 'block' = 'fallback'): Promise<TrialSweepResult> {
  const out: TrialSweepResult = { reminded: 0, ended: 0 }
  const today = new Date(now).toISOString().slice(0, 10)

  const { data: endingData } = await db.rpc('trials_ending', { p_days: reminderDays })
  const ending = (endingData as Ending[] | null) ?? []
  const names = await planNames(db, [...ending.map((e) => e.planId), ...ended.flatMap((e) => [e.planId, e.movedTo ?? ''].filter(Boolean))])

  for (const e of ending) {
    try {
      const plan = names.get(e.planId) ?? e.planId
      const days = Math.max(1, Math.ceil((new Date(e.endsAt).getTime() - now) / DAY_MS))
      await queueTrialEmail(db, e.accountId, 'trial_ending', plan, `${e.endsAt}:${today}`, days, { action: endAction })
      await notify(db, e.accountId, 'trial_ending', `Your ${plan} trial ends in ${days} ${days === 1 ? 'day' : 'days'}`, 'Choose a plan to keep your features and limits.')
      await crmTrack('trial_ending', { accountId: e.accountId, properties: { plan: e.planId, days_left: days }, onceKey: `trial_ending:${e.accountId}:${e.endsAt}:${today}` })
      await db.rpc('trial_reminded', { p_account: e.accountId })
      out.reminded += 1
    } catch (err) {
      console.error('[trial] reminder failed:', err instanceof Error ? err.message : err)
    }
  }

  for (const e of ended) {
    try {
      const plan = names.get(e.planId) ?? e.planId
      const action = e.action ?? 'fallback'
      const moved = e.movedTo && e.movedTo !== 'free' ? (names.get(e.movedTo) ?? e.movedTo) : undefined
      await queueTrialEmail(db, e.accountId, 'trial_ended', plan, today, undefined, { action, fallbackPlan: moved })
      await notify(
        db,
        e.accountId,
        'trial_ended',
        `Your ${plan} trial has ended`,
        action === 'block'
          ? 'Choose a plan to keep using OgaDesk. Nothing has been deleted.'
          : `You're now on the ${moved ?? 'Free'} plan. Choose a plan to get your features back.`,
      )
      await crmTrack('trial_ended', { accountId: e.accountId, properties: { plan: e.planId, action }, onceKey: `trial_ended:${e.accountId}:${today}` })
      out.ended += 1
    } catch (err) {
      console.error('[trial] ended notice failed:', err instanceof Error ? err.message : err)
    }
  }
  return out
}
