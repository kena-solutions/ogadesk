// Integration activity lines in a conversation (appointment answered, payment received). Stored as an 'event' message
// (migration 090) whose text is a marker + JSON, so the inbox can render it in the viewer's language. Pure and client-safe;
// the web-chat widget hides these lines.


export const EVENT_PREFIX = '#evt:'
export type ActivityKind = 'appointment_accepted' | 'appointment_declined' | 'appointment_tentative' | 'appointment_cancelled' | 'appointment_rescheduled' | 'payment_received' | 'payment_failed'

export function encodeEventLine(kind: ActivityKind, params: Record<string, string | number | null>): string {
  return `${EVENT_PREFIX}${kind}|${JSON.stringify(params)}`
}

export function parseEventLine(text: string | null | undefined): { kind: ActivityKind; params: Record<string, string | number | null> } | null {
  if (!text || !text.startsWith(EVENT_PREFIX)) return null
  const rest = text.slice(EVENT_PREFIX.length)
  const bar = rest.indexOf('|')
  if (bar < 1) return null
  try {
    return { kind: rest.slice(0, bar) as ActivityKind, params: JSON.parse(rest.slice(bar + 1)) as Record<string, string | number | null> }
  } catch {
    return null
  }
}

