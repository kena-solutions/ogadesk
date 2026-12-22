/**
 * Product events for the signup funnel. A no-op until an analytics tool has loaded (see AnalyticsLoader), so callers can
 * fire it unconditionally. Events go to the Google dataLayer (Tag Manager / GA4) and to PostHog, whichever exist.
 * Properties must never contain names, emails, phone numbers or message text.
 */
export type AnalyticsEvent = 'signed_up' | 'channel_connected' | 'message_sent' | 'upgraded'
type Props = Record<string, string | number | boolean | null>

interface Sinks {
  posthog?: { capture: (event: string, props?: Props) => void; identify: (id: string, props?: Props) => void; reset: () => void }
}
const sinks: Sinks = {}
// PostHog loads asynchronously; an identify() that arrives first is replayed once it is there.
let pendingIdentity: { id: string; props: Props } | null = null

export function registerPosthog(client: Sinks['posthog'] | undefined): void {
  sinks.posthog = client
  if (client && pendingIdentity) {
    try {
      client.identify(pendingIdentity.id, pendingIdentity.props)
    } catch {
      /* ignore */
    }
  }
}

export function trackEvent(event: AnalyticsEvent, props: Props = {}): void {
  if (typeof window === 'undefined') return
  try {
    const w = window as unknown as { dataLayer?: unknown[] }
    if (w.dataLayer) w.dataLayer.push({ event, ...props })
    sinks.posthog?.capture(event, props)
  } catch {
    /* analytics must never break the app */
  }
}

const firedOnce = new Set<string>()

/** Like trackEvent, but at most once per browser tab session (for events that would otherwise fire on every click). */
export function trackEventOnce(event: AnalyticsEvent, props: Props = {}): void {
  if (firedOnce.has(event)) return
  firedOnce.add(event)
  trackEvent(event, props)
}

export function identifyUser(id: string, props: Props = {}): void {
  pendingIdentity = { id, props }
  try {
    sinks.posthog?.identify(id, props)
  } catch {
    /* ignore */
  }
}

export function resetIdentity(): void {
  pendingIdentity = null
  try {
    sinks.posthog?.reset()
  } catch {
    /* ignore */
  }
}
