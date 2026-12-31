import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CRON_JOBS, CRON_ORIGIN, JOB_CONCURRENCY, runScheduled, type CronEnv } from './run'

const fetchSelf = vi.fn()
const env = (over: Partial<CronEnv> = {}): CronEnv => ({
  WORKER_SELF_REFERENCE: { fetch: (r: Request) => fetchSelf(r) },
  AUTOMATION_CRON_SECRET: 'auto-secret',
  ...over,
})

beforeEach(() => {
  fetchSelf.mockReset().mockResolvedValue(new Response('{}', { status: 200 }))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('runScheduled', () => {
  it('calls each job with its own secret, method and path through the self binding', async () => {
    const out = await runScheduled(env())
    expect(out).toEqual([
      { job: 'crm-flush', result: 200 },
      { job: 'fx-refresh', result: 200 },
      { job: 'automations', result: 200 },
      { job: 'automation-schedules', result: 200 },
      { job: 'flows', result: 200 },
      { job: 'form-stats', result: 200 },
      { job: 'knowledge', result: 200 },
      { job: 'ai-followups', result: 200 },
      { job: 'ai-suggestions', result: 200 },
      { job: 'ai-auto-tag', result: 200 },
      { job: 'promise-reminders', result: 200 },
      { job: 'chat-offline-alerts', result: 200 },
      { job: 'ads-sync', result: 200 },
      { job: 'conversions', result: 200 },
      { job: 'integrations-sync', result: 200 },
      { job: 'google-contacts-sync', result: 200 },
      { job: 'custom-domains', result: 200 },
      { job: 'email-domains', result: 200 },
      { job: 'billing-sweep', result: 200 },
      { job: 'performance-reports', result: 200 },
      { job: 'outbound-queue', result: 200 },
      { job: 'broadcasts', result: 200 },
    ])
    const sent = fetchSelf.mock.calls.map((call) => {
      const r = call[0] as Request
      return [r.method, new URL(r.url).pathname, r.headers.get('x-cron-secret'), new URL(r.url).origin]
    })
    expect(sent).toEqual([
      ['POST', '/api/crm/flush', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/currency/refresh', 'auto-secret', CRON_ORIGIN],
      ['GET', '/api/automations/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/automations/schedules/cron', 'auto-secret', CRON_ORIGIN],
      ['GET', '/api/flows/cron', 'auto-secret', CRON_ORIGIN],
      ['GET', '/api/forms/stats/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/ai/knowledge/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/ai/followups/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/ai/suggestions/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/ai/auto-tag/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/promises/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/chat/offline-alerts/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/ads/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/conversions/flush', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/integrations/sync/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/integrations/google-contacts/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/domains/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/channels/email/domains/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/billing/sweep', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/reports/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/outbound/cron', 'auto-secret', CRON_ORIGIN],
      ['POST', '/api/broadcasts/cron', 'auto-secret', CRON_ORIGIN],
    ])
  })

  it('runs only the schedule jobs on the every-minute trigger, and everything else on the other', async () => {
    expect((await runScheduled(env(), '* * * * *')).map((o) => o.job)).toEqual(['automation-schedules', 'broadcasts'])
    expect((await runScheduled(env(), '*/5 * * * *')).map((o) => o.job)).not.toContain('broadcasts')
  })

  it('skips jobs whose secret is not set, without calling them', async () => {
    expect((await runScheduled(env({ AUTOMATION_CRON_SECRET: undefined }))).every((o) => o.result === 'skipped')).toBe(true)
  })

  it('keeps going when one job fails or answers an error', async () => {
    fetchSelf
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(new Response('no', { status: 503 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
    const out = await runScheduled(env())
    expect(out.map((o) => o.result)).toEqual(['error', 503, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200])
  })

  it('runs only a few jobs at once, and still all of them', async () => {
    let inFlight = 0
    let most = 0
    fetchSelf.mockImplementation(async () => {
      most = Math.max(most, ++inFlight)
      await new Promise((resolve) => setTimeout(resolve, 1))
      inFlight--
      return new Response('{}', { status: 200 })
    })
    const out = await runScheduled(env())
    expect(most).toBe(JOB_CONCURRENCY)
    expect(out.map((o) => o.job)).toEqual(CRON_JOBS.map((j) => j.name))
  })

  it('lists exactly the jobs the app has endpoints for', () => {
    expect(CRON_JOBS.map((j) => j.path)).toEqual(['/api/crm/flush', '/api/currency/refresh', '/api/automations/cron', '/api/automations/schedules/cron', '/api/flows/cron', '/api/forms/stats/cron', '/api/ai/knowledge/cron', '/api/ai/followups/cron', '/api/ai/suggestions/cron', '/api/ai/auto-tag/cron', '/api/promises/cron', '/api/chat/offline-alerts/cron', '/api/ads/cron', '/api/conversions/flush', '/api/integrations/sync/cron', '/api/integrations/google-contacts/cron', '/api/domains/cron', '/api/channels/email/domains/cron', '/api/billing/sweep', '/api/reports/cron', '/api/outbound/cron', '/api/broadcasts/cron'])
  })
})
