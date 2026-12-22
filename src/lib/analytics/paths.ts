/**
 * Where analytics may run. Never on pages shown to a customer's own visitors (public forms, the chat widget, embeds)
 * or whose URL carries a secret (invitation, password reset, OAuth).
 */
const EXCLUDED = /^\/(f|embed|join|reset-password|forgot-password|oauth|data-deletion|auth)(\/|$)|^\/embed\.js$/

export function isAnalyticsExcluded(pathname: string | null): boolean {
  return !pathname || EXCLUDED.test(pathname)
}

/** The signed-in app (mirrors protectedPaths in src/middleware.ts; middleware.test.ts keeps that list complete). */
const APP = /^\/(dashboard|inbox|contacts|pipelines|broadcasts|automations|flows|agents|ai|notifications|forms|message-templates|affiliate|settings|integrations)(\/|$)/

export function isAppPath(pathname: string | null): boolean {
  return !!pathname && APP.test(pathname)
}
