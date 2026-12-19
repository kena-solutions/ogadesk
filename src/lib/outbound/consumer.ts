// The queue consumer, run by the Worker entry (worker/custom-worker.ts). Like the cron, it calls the
// app's own guarded endpoint through the self binding, so sending runs inside the normal app context.

import { CRON_ORIGIN, type CronEnv } from '../cron/run'

export interface OutboundBatch {
  messages: readonly {
    body: { id?: string }
    ack(): void
    retry(options?: { delaySeconds: number }): void
  }[]
}

export async function consumeOutbound(batch: OutboundBatch, env: CronEnv): Promise<void> {
  for (const message of batch.messages) {
    const secret = env.AUTOMATION_CRON_SECRET
    if (!secret) {
      message.retry({ delaySeconds: 300 })
      continue
    }
    try {
      const res = await env.WORKER_SELF_REFERENCE.fetch(
        new Request(`${CRON_ORIGIN}/api/outbound/deliver`, {
          method: 'POST',
          headers: { 'x-cron-secret': secret, 'content-type': 'application/json' },
          body: JSON.stringify({ id: message.body.id }),
          signal: AbortSignal.timeout(60_000),
        }),
      )
      if (!res.ok) throw new Error(`deliver answered ${res.status}`)
      const { retryAfterSec } = (await res.json()) as { retryAfterSec?: number }
      if (retryAfterSec !== undefined) message.retry({ delaySeconds: retryAfterSec })
      else message.ack()
    } catch (err) {
      console.error('[outbound] delivery failed:', err instanceof Error ? err.message : err)
      message.retry({ delaySeconds: 60 })
    }
  }
}
