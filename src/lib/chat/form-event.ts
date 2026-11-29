/**
 * Funnel beacon for the live-chat widget: `view` when the panel opens, `start` when the visitor
 * sends their first message. The same endpoint lead forms use, so the widget gets the same stats
 * (the server ignores bots and counts one per visitor per 30 minutes). Never throws.
 */
export function sendFormEvent(publicId: string, type: 'view' | 'start', visitorId: string, fetchImpl: typeof fetch = fetch): void {
  if (!publicId || visitorId.length < 8) return
  try {
    void fetchImpl(`/api/public/forms/${encodeURIComponent(publicId)}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, visitorId }),
      keepalive: true,
    }).catch(() => undefined)
  } catch {
    /* analytics only */
  }
}
