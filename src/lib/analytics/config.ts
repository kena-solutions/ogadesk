import { metaValue, type MetaKey } from '@/lib/platform-config'

/**
 * Which analytics tools to load, from the admin console (Platform settings → Analytics) or, failing that, the Worker
 * environment (same names). Every id is validated again here, because it is written into a <script> on every page.
 * Nothing is returned unless ANALYTICS_ENABLED is "on" and at least one id is valid.
 */
export interface AnalyticsConfig {
  gtmId: string | null
  gaId: string | null
  posthogKey: string | null
  posthogHost: string
  clarityId: string | null
  /** Record sessions inside the signed-in app (always with every piece of text hidden). */
  recordApp: boolean
}

export const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com'

const PATTERNS = {
  gtmId: /^GTM-[A-Z0-9]{4,10}$/,
  gaId: /^G-[A-Z0-9]{6,12}$/,
  posthogKey: /^phc_[A-Za-z0-9]{20,}$/,
  posthogHost: /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/,
  clarityId: /^[a-z0-9]{8,12}$/,
} as const

const valid = (re: RegExp, v: string | undefined): string | null => {
  const t = v?.trim()
  return t && re.test(t) ? t : null
}

type Read = (key: MetaKey) => Promise<string | undefined>

export async function buildAnalyticsConfig(read: Read): Promise<AnalyticsConfig | null> {
  if ((await read('ANALYTICS_ENABLED'))?.trim().toLowerCase() !== 'on') return null
  const [gtm, ga, phKey, phHost, clarity, rec] = await Promise.all([
    read('ANALYTICS_GTM_ID'),
    read('ANALYTICS_GA_ID'),
    read('ANALYTICS_POSTHOG_KEY'),
    read('ANALYTICS_POSTHOG_HOST'),
    read('ANALYTICS_CLARITY_ID'),
    read('ANALYTICS_RECORD_APP'),
  ])
  const config: AnalyticsConfig = {
    gtmId: valid(PATTERNS.gtmId, gtm),
    gaId: valid(PATTERNS.gaId, ga),
    posthogKey: valid(PATTERNS.posthogKey, phKey),
    posthogHost: valid(PATTERNS.posthogHost, phHost) ?? DEFAULT_POSTHOG_HOST,
    clarityId: valid(PATTERNS.clarityId, clarity),
    recordApp: rec?.trim().toLowerCase() === 'on',
  }
  return config.gtmId || config.gaId || config.posthogKey || config.clarityId ? config : null
}

/** For the root layout. Never throws: analytics must not be able to break a page. */
export async function getAnalyticsConfig(): Promise<AnalyticsConfig | null> {
  try {
    return await buildAnalyticsConfig((k) => metaValue(k))
  } catch {
    return null
  }
}
