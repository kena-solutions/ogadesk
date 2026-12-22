'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import Script from 'next/script'

import type { AnalyticsConfig } from '@/lib/analytics/config'
import { isAnalyticsExcluded, isAppPath } from '@/lib/analytics/paths'
import { registerPosthog } from '@/lib/analytics/track'

/**
 * Loads the analytics tools the platform admin turned on (Platform settings → Analytics). Decides per page:
 *  - customers' public forms, the chat widget, embeds and pages with a secret in the URL: nothing, ever;
 *  - the signed-in app: Google tags and PostHog events yes; recordings (Clarity, PostHog) only when the admin allows it,
 *    and then with every piece of text and every input hidden;
 *  - everywhere else (marketing site, sign-in): everything that is configured.
 * A tool that is already loaded when someone moves to an excluded page is paused, not left running.
 */

type ClarityFn = (...args: unknown[]) => void
type PosthogClient = typeof import('posthog-js').default

const stripQuery = (u: unknown) => (typeof u === 'string' ? u.split(/[?#]/)[0] : u)

let posthogLoading: Promise<PosthogClient | null> | null = null
function loadPosthog(key: string, host: string): Promise<PosthogClient | null> {
  posthogLoading ??= import('posthog-js')
    .then(({ default: posthog }) => {
      posthog.init(key, {
        api_host: host,
        // No cookies and no local storage: a visitor is only recognised once they sign in (see AnalyticsIdentify).
        persistence: 'memory',
        person_profiles: 'identified_only',
        capture_pageview: 'history_change',
        // Clicks are counted, but never the words on the element or its attributes.
        mask_all_text: true,
        mask_all_element_attributes: true,
        disable_surveys: true,
        enable_recording_console_log: false,
        disable_session_recording: true, // started per page below
        session_recording: { maskAllInputs: true, maskTextSelector: '*', recordHeaders: false, recordBody: false, blockSelector: '[data-ph-block]' },
        // Page addresses can carry tokens (?code=, ?next=): keep the path only.
        before_send: (event) => {
          if (event?.properties) {
            for (const k of ['$current_url', '$referrer', '$initial_current_url', '$initial_referrer']) {
              if (k in event.properties) event.properties[k] = stripQuery(event.properties[k])
            }
          }
          return event
        },
      })
      registerPosthog(posthog)
      return posthog
    })
    .catch(() => null)
  return posthogLoading
}

export function AnalyticsLoader({ config }: { config: AnalyticsConfig | null }) {
  const pathname = usePathname()
  const excluded = isAnalyticsExcluded(pathname)
  const inApp = isAppPath(pathname)
  const recordHere = !excluded && (!inApp || !!config?.recordApp)

  // PostHog: load on first allowed page, then follow the page rules.
  useEffect(() => {
    if (!config?.posthogKey) return
    let cancelled = false
    void (async () => {
      const ph = posthogLoading ? await posthogLoading : excluded ? null : await loadPosthog(config.posthogKey!, config.posthogHost)
      if (!ph || cancelled) return
      if (excluded) {
        ph.opt_out_capturing()
        return
      }
      ph.opt_in_capturing({ captureEventName: false })
      if (recordHere) ph.startSessionRecording()
      else ph.stopSessionRecording()
    })()
    return () => {
      cancelled = true
    }
  }, [config?.posthogKey, config?.posthogHost, excluded, recordHere])

  // Clarity: keep the signed-in app masked, and pause recording where it is not allowed.
  useEffect(() => {
    if (!config?.clarityId) return
    const body = document.body
    if (inApp) body.setAttribute('data-clarity-mask', 'true')
    else body.removeAttribute('data-clarity-mask')
    const clarity = (window as unknown as { clarity?: ClarityFn }).clarity
    try {
      if (clarity) clarity(recordHere ? 'start' : 'stop')
    } catch {
      /* ignore */
    }
  }, [config?.clarityId, inApp, recordHere])

  if (!config || excluded) return null
  return (
    <>
      {config.gtmId && (
        <Script
          id="analytics-gtm"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer',${JSON.stringify(config.gtmId)});`,
          }}
        />
      )}
      {config.gaId && (
        <>
          <Script id="analytics-ga-src" strategy="afterInteractive" src={`https://www.googletagmanager.com/gtag/js?id=${config.gaId}`} />
          <Script
            id="analytics-ga"
            strategy="afterInteractive"
            dangerouslySetInnerHTML={{
              __html: `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(config.gaId)},{page_location:location.origin+location.pathname});`,
            }}
          />
        </>
      )}
      {config.clarityId && recordHere && (
        <Script
          id="analytics-clarity"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script",${JSON.stringify(config.clarityId)});`,
          }}
        />
      )}
    </>
  )
}
