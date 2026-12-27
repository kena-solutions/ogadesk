/** The page the person is on now, to come back to after paying (browser only). Null when it is not a plain path. */
export function currentReturnPath(): string | null {
  return typeof window === 'undefined' ? null : safeReturnPath(`${window.location.pathname}${window.location.search}`)
}

/**
 * A page of ours to send the customer back to after paying (so buying credits mid-campaign lands back in it).
 * Only a plain path on this site is accepted; anything that could leave the site gives null.
 */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 300) return null
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null
  if (/[\u0000-\u001f]/.test(value)) return null
  try {
    const u = new URL(value, 'https://site.invalid')
    return u.origin === 'https://site.invalid' ? `${u.pathname}${u.search}` : null
  } catch {
    return null
  }
}
