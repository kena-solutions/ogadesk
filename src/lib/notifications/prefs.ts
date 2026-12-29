// Which alerts a person wants, and where. Stored in profiles.notification_prefs; a missing entry means "on".

export const NOTIFY_EVENTS = ['ai_handoff', 'customer_promise_due', 'performance_report', 'chat_unseen'] as const
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number]
export type NotifyChannel = 'inapp' | 'email'
export type NotificationPrefs = Partial<Record<NotifyEvent, Partial<Record<NotifyChannel, boolean>>>>

/** Whether this person wants the event on this channel. Anything not explicitly switched off is on. */
export function wants(prefs: unknown, event: NotifyEvent, channel: NotifyChannel): boolean {
  if (!prefs || typeof prefs !== 'object') return true
  const entry = (prefs as Record<string, unknown>)[event]
  if (!entry || typeof entry !== 'object') return true
  return (entry as Record<string, unknown>)[channel] !== false
}

/** Keep only known events and boolean values, so a bad request can't store junk. */
export function cleanPrefs(input: unknown): NotificationPrefs {
  const out: NotificationPrefs = {}
  if (!input || typeof input !== 'object') return out
  for (const event of NOTIFY_EVENTS) {
    const entry = (input as Record<string, unknown>)[event]
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const clean: Partial<Record<NotifyChannel, boolean>> = {}
    if (typeof e.inapp === 'boolean') clean.inapp = e.inapp
    if (typeof e.email === 'boolean') clean.email = e.email
    out[event] = clean
  }
  return out
}
