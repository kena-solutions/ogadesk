import type { EventMessage } from './campaign-events'

// The events queue (wrangler.jsonc: EVENTS_QUEUE). The webhook and the tracking links only put things
// here; a consumer applies them in batches.

const EVENTS_PER_MESSAGE = 50
const MESSAGES_PER_SEND = 100

interface EventsQueue {
  sendBatch(messages: { body: unknown }[]): Promise<void>
}

async function queue(): Promise<EventsQueue | null> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare')
    return (getCloudflareContext().env as unknown as { EVENTS_QUEUE?: EventsQueue }).EVENTS_QUEUE ?? null
  } catch {
    return null
  }
}

/** PostShiba's reports in queue-sized pieces. */
export function splitEvents(events: unknown[]): EventMessage[] {
  const out: EventMessage[] = []
  for (let i = 0; i < events.length; i += EVENTS_PER_MESSAGE) out.push({ events: events.slice(i, i + EVENTS_PER_MESSAGE) })
  return out
}

/** true = queued; false = there is no queue here (local, tests), so the caller applies them itself. Throws if the queue refused. */
export async function enqueueEventMessages(messages: EventMessage[]): Promise<boolean> {
  const q = await queue()
  if (!q) return false
  for (let i = 0; i < messages.length; i += MESSAGES_PER_SEND) {
    await q.sendBatch(messages.slice(i, i + MESSAGES_PER_SEND).map((body) => ({ body })))
  }
  return true
}
