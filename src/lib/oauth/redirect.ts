// Which redirect URIs an AI app may register. A code is only ever sent to a registered address, so this is what stops
// an attacker from collecting approvals. https, loopback http (desktop apps) and app-specific schemes (cursor://,
// vscode://) are fine; schemes that run code or read files never are.

const BLOCKED_SCHEMES = new Set(['javascript', 'data', 'file', 'vbscript', 'blob', 'about', 'ftp', 'ws', 'wss', 'chrome', 'chrome-extension'])
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

export function isAllowedRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length === 0 || uri.length > 2000) return false
  let u: URL
  try { u = new URL(uri) } catch { return false }
  if (u.hash) return false // RFC 6749: no fragment
  if (u.username || u.password) return false
  const scheme = u.protocol.slice(0, -1).toLowerCase()
  if (scheme === 'https') return u.hostname.length > 0
  if (scheme === 'http') return LOOPBACK.has(u.hostname)
  if (BLOCKED_SCHEMES.has(scheme)) return false
  return /^[a-z][a-z0-9.+-]{1,40}$/.test(scheme)
}

/** Exact string match against the registered list (loopback apps may vary the port, per RFC 8252 §7.3). */
export function redirectMatches(registered: readonly string[], given: string): boolean {
  if (registered.includes(given)) return true
  try {
    const g = new URL(given)
    if (g.protocol !== 'http:' || !LOOPBACK.has(g.hostname)) return false
    return registered.some((r) => {
      const u = new URL(r)
      return u.protocol === 'http:' && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search
    })
  } catch {
    return false
  }
}

/** Short host (or scheme) to show people on the approval screen. */
export function redirectLabel(uri: string): string {
  try {
    const u = new URL(uri)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.host : `${u.protocol}//`
  } catch {
    return uri.slice(0, 60)
  }
}

/** Build the address to send the person back to, with code/error and state appended safely. */
export function callbackUrl(redirectUri: string, params: Record<string, string | null | undefined>): string {
  const u = new URL(redirectUri)
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v)
  return u.toString()
}
