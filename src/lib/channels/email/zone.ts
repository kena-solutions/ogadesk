// Pure helpers for the DNS step: a zone file the customer can import, and which DNS host they use.

import type { DnsRecord } from './postshiba'

/** example.com from mail.example.com; example.com.ng from mail.example.com.ng. Used when DNS cannot be asked. */
export function baseDomain(domain: string): string {
  const labels = domain.split('.')
  const twoPart = labels.length > 2 && labels.at(-1)!.length === 2 && ['com', 'co', 'net', 'org', 'gov', 'edu', 'ac'].includes(labels.at(-2)!)
  return labels.slice(twoPart ? -3 : -2).join('.')
}

/** What to type in the Name box: most DNS hosts add the domain themselves. */
export function shortName(name: string, zone: string): string {
  const full = fullName(name, zone)
  return full === zone ? '@' : full.slice(0, -(zone.length + 1))
}

/** PostShiba's name for a record as a fully qualified name (no trailing dot). */
export function fullName(name: string, zone: string): string {
  const n = name.replace(/\.$/, '').toLowerCase()
  if (n === '@') return zone
  return n === zone || n.endsWith(`.${zone}`) ? n : `${n}.${zone}`
}

/** TXT data is quoted, in chunks of at most 255 characters (long DKIM keys need several). */
function txt(value: string): string {
  const chunks = value.match(/.{1,255}/g) ?? ['']
  return chunks.map((c) => `"${c.replace(/(["\\])/g, '\\$1')}"`).join(' ')
}

/** A BIND zone file, the import format Cloudflare, Route 53, GoDaddy and others accept. */
export function zoneFile(records: DnsRecord[], zone: string): string {
  const lines = records.map((r) => {
    const name = `${fullName(r.name, zone)}.`
    if (r.type === 'TXT') return `${name} 3600 IN TXT ${txt(r.value)}`
    if (r.type === 'MX') return `${name} 3600 IN MX ${r.priority ?? 10} ${r.value.replace(/\.$/, '')}.`
    // The tag stops Cloudflare proxying the record on import; other hosts read it as a comment.
    return `${name} 3600 IN CNAME ${r.value.replace(/\.$/, '')}. ; cf_tags=cf-proxied:false`
  })
  return [`; DNS records for ${zone}`, ...lines, ''].join('\n')
}

export interface DnsHost {
  name: string
  url: string
}

/** Nameserver suffix → where that host's records are edited. */
const HOSTS: { match: RegExp; name: string; url: (zone: string) => string }[] = [
  { match: /\.ns\.cloudflare\.com$/, name: 'Cloudflare', url: (z) => `https://dash.cloudflare.com/?to=/:account/${z}/dns/records` },
  { match: /\.domaincontrol\.com$/, name: 'GoDaddy', url: (z) => `https://dcc.godaddy.com/manage/${z}/dns` },
  { match: /\.registrar-servers\.com$/, name: 'Namecheap', url: (z) => `https://ap.www.namecheap.com/Domains/DomainControlPanel/${z}/advancedns` },
  { match: /\.awsdns-\d+\./, name: 'AWS Route 53', url: () => 'https://console.aws.amazon.com/route53/v2/hostedzones' },
  { match: /\.(googledomains|squarespacedns)\.com$/, name: 'Squarespace', url: (z) => `https://account.squarespace.com/domains/managed/${z}/dns/dns-settings` },
  { match: /\.vercel-dns\.com$/, name: 'Vercel', url: () => 'https://vercel.com/dashboard/domains' },
  { match: /\.dns-parking\.com$/, name: 'Hostinger', url: (z) => `https://hpanel.hostinger.com/domain/${z}/dns` },
  { match: /\.digitalocean\.com$/, name: 'DigitalOcean', url: (z) => `https://cloud.digitalocean.com/networking/domains/${z}` },
  { match: /\.whogohost\.com$|\.go54\.com$/, name: 'GO54 (Whogohost)', url: () => 'https://app.go54.com' },
]

export function dnsHost(nameservers: string[], zone: string): DnsHost | null {
  for (const ns of nameservers.map((n) => n.toLowerCase().replace(/\.$/, ''))) {
    const host = HOSTS.find((h) => h.match.test(ns))
    if (host) return { name: host.name, url: host.url(zone) }
  }
  return null
}

/**
 * Which zone a domain's records live in and who hosts it, asked over DNS-over-HTTPS.
 * Walks up from mail.example.com to example.com. Never throws: the panel works without it.
 */
export async function lookupZone(domain: string, fetchImpl: typeof fetch = fetch): Promise<{ zone: string; host: DnsHost | null }> {
  const labels = domain.split('.')
  for (let i = 0; i <= labels.length - 2; i++) {
    const zone = labels.slice(i).join('.')
    try {
      const res = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(zone)}&type=NS`, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(5_000),
      })
      const json = (await res.json()) as { Answer?: { type: number; data: string }[] }
      const ns = (json.Answer ?? []).filter((a) => a.type === 2).map((a) => a.data)
      if (ns.length > 0) return { zone, host: dnsHost(ns, zone) }
    } catch {
      break
    }
  }
  return { zone: baseDomain(domain), host: null }
}

const DNS_TYPE = { CNAME: 5, TXT: 16, MX: 15 } as const

/**
 * Has the customer added any of these records yet? Asked over DNS-over-HTTPS, so the provider is only
 * asked to verify once there is something to find (it allows few checks an hour). A failed lookup says
 * yes: it must never keep a domain from being checked.
 */
export async function recordsPublished(records: DnsRecord[], zone: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (records.length === 0) return true
  try {
    for (const r of records) {
      const res = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(fullName(r.name, zone))}&type=${r.type}`, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(5_000),
      })
      const json = (await res.json()) as { Answer?: { type: number }[] }
      if ((json.Answer ?? []).some((a) => a.type === DNS_TYPE[r.type])) return true
    }
    return false
  } catch {
    return true
  }
}
