// Split / join a URL for the scheme dropdown + text box. Pure, so it is tested.

export type UrlScheme = 'https' | 'http'

const WEB = /^(https?):\/\//i
const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

export function splitUrl(value: string): { scheme: UrlScheme | null; rest: string } {
  const m = WEB.exec(value)
  if (m) return { scheme: m[1].toLowerCase() as UrlScheme, rest: value.slice(m[0].length) }
  return { scheme: null, rest: value }
}

/**
 * The full value to store. Empty text stores ''. Other schemes (ftp://...) and
 * templated values ({{...}}) are kept exactly as typed.
 */
export function joinUrl(scheme: UrlScheme, typed: string): string {
  const { scheme: pasted, rest } = splitUrl(typed.trim())
  if (!rest) return ''
  if (!pasted && (ANY_SCHEME.test(rest) || rest.startsWith('{{'))) return rest
  return `${pasted ?? scheme}://${rest}`
}
