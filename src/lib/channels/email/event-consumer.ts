// The events queue consumer, run by the Worker entry. One call applies the whole batch through the
// app's guarded endpoint, so a hundred queue messages cost one round trip and one set of statements.

import { CRON_ORIGIN, type CronEnv } from '../../cron/run'

export interface EventsBatch {
  messages: readonly { body: unknown; ack(): void; retry(options?: { delaySeconds: number }): void }[]
}

export async function consumeEvents(batch: EventsBatch, env: CronEnv): Promise<void> {
  const secret = env.AUTOMATION_CRON_SECRET
  if (!secret) {
    for (const m of batch.messages) m.retry({ delaySeconds: 300 })
    return
  }
  try {
    const res = await env.WORKER_SELF_REFERENCE.fetch(
      new Request(`${CRON_ORIGIN}/api/channels/email/events/process`, {
        method: 'POST',
        headers: { 'x-cron-secret': secret, 'content-type': 'application/json' },
        body: JSON.stringify({ messages: batch.messages.map((m) => m.body) }),
        signal: AbortSignal.timeout(60_000),
      }),
    )
    if (!res.ok) throw new Error(`events answered ${res.status}`)
    for (const m of batch.messages) m.ack()
  } catch (err) {
    console.error('[events] batch failed:', err instanceof Error ? err.message : err)
    // Applying is idempotent (event ids), so the whole batch can simply go round again.
    for (const m of batch.messages) m.retry({ delaySeconds: 60 })
  }
}
