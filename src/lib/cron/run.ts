// ============================================================
// What the Cloudflare Cron Trigger does. Cloudflare calls the Worker's
// `scheduled` handler on the schedule in wrangler.jsonc (every 5 minutes);
// that handler (worker/custom-worker.ts) runs these jobs by calling the app's
// own secret-guarded endpoints through the self-reference service binding, so
// the work runs inside the normal Next.js request context (database, env,
// logging) and the secrets never leave Cloudflare.
//
// A job whose secret is not configured is skipped (and logged), so turning on a
// feature = setting its secret; nothing else to wire.
// ============================================================

export interface CronEnv {
  /** Service binding to this same Worker (see wrangler.jsonc `services`). */
  WORKER_SELF_REFERENCE: { fetch(request: Request): Promise<Response> }
  AUTOMATION_CRON_SECRET?: string
}

export interface CronJob {
  name: string
  path: string
  method: 'GET' | 'POST'
  /** Which secret authorises the call (sent as `x-cron-secret`). */
  secret: 'AUTOMATION_CRON_SECRET'
  /** Runs on the every-minute trigger instead of the five-minute one. */
  everyMinute?: boolean
}

/** The every-minute trigger in wrangler.jsonc. */
export const MINUTE_CRON = '* * * * *'

/** The host the self-call is addressed to; the binding routes it to this Worker. */
export const CRON_ORIGIN = 'https://ogadesk.com'
const JOB_TIMEOUT_MS = 50_000
/** Every job is a full app request in this Worker's 128 MB, so only a few run at once. */
export const JOB_CONCURRENCY = 3

export const CRON_JOBS: readonly CronJob[] = [
  // Drain the CRM / email outbox (retries after a provider outage).
  { name: 'crm-flush', path: '/api/crm/flush', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Exchange rates for price display (one free-API call a day; the endpoint is a no-op otherwise).
  { name: 'fx-refresh', path: '/api/currency/refresh', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Time-based automations and "wait" steps.
  { name: 'automations', path: '/api/automations/cron', method: 'GET', secret: 'AUTOMATION_CRON_SECRET' },
  // Scheduled automations: every minute, so they start at the time picked.
  { name: 'automation-schedules', path: '/api/automations/schedules/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET', everyMinute: true },
  // Time out abandoned chatbot flow runs.
  { name: 'flows', path: '/api/flows/cron', method: 'GET', secret: 'AUTOMATION_CRON_SECRET' },
  // Pre-compute the views / leads / conversion shown on the forms list.
  { name: 'form-stats', path: '/api/forms/stats/cron', method: 'GET', secret: 'AUTOMATION_CRON_SECRET' },
  // AI knowledge library: index queued pages / documents, scheduled re-syncs.
  { name: 'knowledge', path: '/api/ai/knowledge/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // AI agents with "nudge quiet customers" on: send the one follow-up that is due.
  { name: 'ai-followups', path: '/api/ai/followups/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Draft knowledge answers from chats a teammate took over (admins accept or dismiss them).
  { name: 'ai-suggestions', path: '/api/ai/suggestions/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Suggest (or add) tags for chats where the customer wrote and then went quiet.
  { name: 'ai-auto-tag', path: '/api/ai/auto-tag/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Customer promises that have come due: remind the assigned agent (else the owner) once.
  { name: 'promise-reminders', path: '/api/promises/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Live chat: remind the team (or a visitor) about messages nobody was online to see, with a growing gap between emails.
  { name: 'chat-offline-alerts', path: '/api/chat/offline-alerts/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Ads: pull the latest Meta / TikTok spend for connected ad accounts (each is synced at most hourly).
  { name: 'ads-sync', path: '/api/ads/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Conversions: send queued Meta / TikTok lead + purchase events (with retries).
  { name: 'conversions', path: '/api/conversions/flush', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Integrations: notice calendar invitations answered and payment links paid.
  { name: 'integrations-sync', path: '/api/integrations/sync/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Google Contacts: two-way contact sync, in small units with progress saved (its own job so it has its own time limit).
  { name: 'google-contacts-sync', path: '/api/integrations/google-contacts/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Customer domains: DNS proof and certificates, so they go live on their own.
  { name: 'custom-domains', path: '/api/domains/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Email domains waiting on DNS: check them so they connect on their own.
  { name: 'email-domains', path: '/api/channels/email/domains/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Billing: expire stale checkouts, move ended paid periods (+ grace) to past_due.
  { name: 'billing-sweep', path: '/api/billing/sweep', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Weekly and monthly performance emails that are due (set in the admin console).
  { name: 'performance-reports', path: '/api/reports/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Safety net for the send queue: put back anything due that never reached it.
  { name: 'outbound-queue', path: '/api/outbound/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET' },
  // Scheduled and repeating broadcasts: every minute, so they leave at the time picked.
  { name: 'broadcasts', path: '/api/broadcasts/cron', method: 'POST', secret: 'AUTOMATION_CRON_SECRET', everyMinute: true },
]

export type CronOutcome = { job: string; result: number | 'skipped' | 'error' }

/** Run every job independently, a few at a time: one failing never stops the others. */
export async function runScheduled(env: CronEnv, cron?: string): Promise<CronOutcome[]> {
  const jobs = cron ? CRON_JOBS.filter((j) => !!j.everyMinute === (cron === MINUTE_CRON)) : CRON_JOBS
  const run = async (job: CronJob): Promise<CronOutcome> => {
    const secret = env[job.secret]
    if (!secret) {
      console.warn(`[cron] ${job.name} skipped: ${job.secret} is not set`)
      return { job: job.name, result: 'skipped' }
    }
    try {
      const res = await env.WORKER_SELF_REFERENCE.fetch(
        new Request(`${CRON_ORIGIN}${job.path}`, {
          method: job.method,
          headers: { 'x-cron-secret': secret },
          signal: AbortSignal.timeout(JOB_TIMEOUT_MS),
        }),
      )
      if (!res.ok) console.error(`[cron] ${job.name} answered ${res.status}`)
      return { job: job.name, result: res.status }
    } catch (err) {
      console.error(`[cron] ${job.name} failed:`, err instanceof Error ? err.message : err)
      return { job: job.name, result: 'error' }
    }
  }

  const outcomes = new Array<CronOutcome>(jobs.length)
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++
      outcomes[i] = await run(jobs[i])
    }
  }
  await Promise.all(Array.from({ length: JOB_CONCURRENCY }, worker))
  return outcomes
}
