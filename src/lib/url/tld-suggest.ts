// TLD autosuggest for the URL input. Pure, so it is tested.

const TLDS = ['com', 'org', 'net', 'io', 'co', 'app', 'dev', 'ai', 'ng', 'com.ng', 'co.uk', 'co.za', 'ke', 'gh', 'me', 'info', 'biz', 'edu', 'gov']

const MAX = 6

/**
 * Completions for what the user has typed after the scheme, while they are
 * still typing the host: "acme" -> acme.com, acme.org...; "acme.c" -> acme.com,
 * acme.co...; "acme.co.u" -> acme.co.uk. Nothing once a path starts, for
 * templated values, ports, or IP addresses.
 */
export function suggestTlds(rest: string): string[] {
  const host = rest.trim()
  if (!host || /[/?#:@{}\s]/.test(host) || /^[\d.]+$/.test(host) || host.endsWith('..')) return []
  const dots: number[] = []
  for (let i = 0; i < host.length; i++) if (host[i] === '.') dots.push(i)
  const out: string[] = []
  const push = (v: string) => {
    if (v !== host && !out.includes(v)) out.push(v)
  }
  if (dots.length === 0) {
    for (const tld of TLDS) push(`${host}.${tld}`)
  } else {
    // Try the last dot, then the one before it (for two-part TLDs like co.uk).
    for (const k of [dots[dots.length - 1], dots[dots.length - 2]]) {
      if (k === undefined || k === 0) continue
      const root = host.slice(0, k)
      const partial = host.slice(k + 1).toLowerCase()
      for (const tld of TLDS) if (tld.startsWith(partial)) push(`${root}.${tld}`)
    }
  }
  return out.slice(0, MAX)
}
