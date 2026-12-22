import { describe, expect, it } from 'vitest'

import { buildAnalyticsConfig, DEFAULT_POSTHOG_HOST } from './config'
import { isAnalyticsExcluded, isAppPath } from './paths'

const reader = (values: Record<string, string>) => async (key: string) => values[key]

describe('buildAnalyticsConfig', () => {
  it('is off unless the master switch is "on"', async () => {
    expect(await buildAnalyticsConfig(reader({ ANALYTICS_GTM_ID: 'GTM-5DSXKW4M' }))).toBeNull()
    expect(await buildAnalyticsConfig(reader({ ANALYTICS_ENABLED: 'off', ANALYTICS_GTM_ID: 'GTM-5DSXKW4M' }))).toBeNull()
  })

  it('is off when no tool has a valid id', async () => {
    expect(await buildAnalyticsConfig(reader({ ANALYTICS_ENABLED: 'on' }))).toBeNull()
    expect(await buildAnalyticsConfig(reader({ ANALYTICS_ENABLED: 'on', ANALYTICS_GTM_ID: '"><script>alert(1)</script>' }))).toBeNull()
  })

  it('returns only the tools with a valid id, with defaults for the rest', async () => {
    const c = await buildAnalyticsConfig(reader({ ANALYTICS_ENABLED: 'on', ANALYTICS_GTM_ID: ' GTM-5DSXKW4M ', ANALYTICS_GA_ID: 'UA-123', ANALYTICS_CLARITY_ID: 'abcdefghij' }))
    expect(c).toEqual({ gtmId: 'GTM-5DSXKW4M', gaId: null, posthogKey: null, posthogHost: DEFAULT_POSTHOG_HOST, clarityId: 'abcdefghij', recordApp: false })
  })

  it('accepts a PostHog key and an https host, and the in-app recording switch', async () => {
    const key = 'phc_' + 'a'.repeat(30)
    const c = await buildAnalyticsConfig(reader({ ANALYTICS_ENABLED: 'on', ANALYTICS_POSTHOG_KEY: key, ANALYTICS_POSTHOG_HOST: 'https://eu.i.posthog.com', ANALYTICS_RECORD_APP: 'on' }))
    expect(c).toMatchObject({ posthogKey: key, posthogHost: 'https://eu.i.posthog.com', recordApp: true })
    const bad = await buildAnalyticsConfig(reader({ ANALYTICS_ENABLED: 'on', ANALYTICS_POSTHOG_KEY: key, ANALYTICS_POSTHOG_HOST: 'http://evil.test' }))
    expect(bad?.posthogHost).toBe(DEFAULT_POSTHOG_HOST)
  })
})

describe('analytics paths', () => {
  it('never runs on customers\' public pages or secret links', () => {
    for (const p of ['/f/abc', '/embed/chat/xyz', '/embed.js', '/join/tok', '/reset-password', '/forgot-password', '/oauth/authorize', '/data-deletion', '/auth/callback', null]) {
      expect(isAnalyticsExcluded(p)).toBe(true)
    }
    for (const p of ['/', '/pricing', '/login', '/signup', '/dashboard', '/blog/hello', '/forms']) expect(isAnalyticsExcluded(p)).toBe(false)
  })

  it('knows the signed-in app', () => {
    for (const p of ['/dashboard', '/inbox', '/inbox?x=1'.split('?')[0], '/settings/billing', '/forms/123']) expect(isAppPath(p)).toBe(true)
    for (const p of ['/', '/login', '/blog', '/formsomething', null]) expect(isAppPath(p)).toBe(false)
  })
})
