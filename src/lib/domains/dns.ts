// Public DNS lookups over HTTPS, for the ownership proof and for copying a root domain's records before it moves to us.

export type DnsType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'CAA' | 'NS'
const CODES: Record<DnsType, number> = { A: 1, CNAME: 5, MX: 15, TXT: 16, AAAA: 28, CAA: 257, NS: 2 }

export interface DnsRecord {
  type: DnsType
  name: string
  content: string
  priority?: number
}

type Fetch = typeof fetch

/** A TXT answer comes back as quoted chunks: `"v=spf1 " "include:x"`. */
const unquote = (data: string) => (data.startsWith('"') ? [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, '$1')).join('') : data)

/** The records of one type at a name. Throws when DNS cannot be asked (never read that as "no record"). */
export async function lookup(name: string, type: DnsType, fetcher: Fetch = fetch): Promise<DnsRecord[]> {
  const res = await fetcher(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { accept: 'application/dns-json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`DNS lookup answered ${res.status}`)
  const body = (await res.json()) as { Answer?: { name: string; type: number; data: string }[] }
  return (body.Answer ?? [])
    .filter((a) => a.type === CODES[type])
    .map((a) => {
      const rec: DnsRecord = { type, name: a.name.replace(/\.$/, '').toLowerCase(), content: a.data }
      if (type === 'TXT') rec.content = unquote(a.data)
      if (type === 'CNAME' || type === 'NS') rec.content = a.data.replace(/\.$/, '')
      if (type === 'MX') {
        const [priority, host] = a.data.split(/\s+/)
        rec.priority = Number(priority)
        rec.content = (host ?? '').replace(/\.$/, '')
      }
      return rec
    })
}

/** Names that commonly carry records. DNS cannot be listed from outside, so the customer checks the result. */
const COMMON = ['mail', 'smtp', 'imap', 'pop', 'webmail', 'autodiscover', 'autoconfig', 'ftp', 'blog', 'shop', 'app', 'api', 'portal', 'docs', 'help', 'support', 'cpanel', 'calendar', 'drive', 'send', 'em', 'bounce', 'status', 'dev', 'staging']
const DKIM = ['google', 'selector1', 'selector2', 'default', 'k1', 'k2', 'k3', 's1', 's2', 'resend', 'brevo1', 'brevo2', 'mail', 'dkim', 'zoho', 'mxvault', 'pm', 'protonmail', 'protonmail2', 'protonmail3', 'fm1', 'fm2', 'fm3']

/**
 * The records we can find for a root domain. The root's and www's addresses are left out: those names will serve
 * the forms from now on.
 */
export async function copyableRecords(domain: string, fetcher: Fetch = fetch): Promise<DnsRecord[]> {
  const asks: [string, DnsType][] = [
    [domain, 'MX'],
    [domain, 'TXT'],
    [domain, 'CAA'],
    [`_dmarc.${domain}`, 'TXT'],
    ...COMMON.flatMap((s): [string, DnsType][] => [[`${s}.${domain}`, 'CNAME'], [`${s}.${domain}`, 'A'], [`${s}.${domain}`, 'AAAA']]),
    [`send.${domain}`, 'MX'],
    [`send.${domain}`, 'TXT'],
    ...DKIM.flatMap((s): [string, DnsType][] => [[`${s}._domainkey.${domain}`, 'CNAME'], [`${s}._domainkey.${domain}`, 'TXT']]),
  ]
  const found: DnsRecord[] = []
  // In groups, so one domain does not open a hundred connections at once.
  for (let i = 0; i < asks.length; i += 12) {
    const answers = await Promise.all(asks.slice(i, i + 12).map(([name, type]) => lookup(name, type, fetcher).then((r) => r.filter((x) => x.name === name))))
    found.push(...answers.flat())
  }
  // A name with a CNAME cannot hold anything else.
  const aliases = new Set(found.filter((r) => r.type === 'CNAME').map((r) => r.name))
  return found.filter((r) => r.type === 'CNAME' || !aliases.has(r.name))
}
