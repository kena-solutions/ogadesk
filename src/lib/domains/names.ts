// Pure rules for hostnames, shared by the middleware (edge), the server and the settings screen.

/** Free addresses live under this. */
export const FREE_BASE = 'ogadesk.com'

const PLATFORM_HOSTS = new Set([
  'ogadesk.com',
  'www.ogadesk.com',
  'ogadesk.dataslid.com.ng',
  'wacrm.dataslid.com.ng',
  'localhost',
  '127.0.0.1',
  '[::1]',
])

/** Never handed out as a free name: our own hosts, and names that could pass for us. */
const RESERVED = new Set(
  ('www api admin app apps mail email smtp imap pop mx ns ns1 ns2 ftp saas domains domain support help docs blog status ' +
    'demo staging staging-api dev test preview static cdn assets img media billing pay payment checkout secure security ' +
    'login signin signup auth oauth account accounts dashboard verify partners affiliate ogadesk oga webhook webhooks mcp go m').split(' '),
)

/** The host part of a Host header, lowercased, without port or trailing dot. */
export function hostName(header: string | null | undefined): string {
  const h = (header ?? '').trim().toLowerCase()
  const bare = h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : h.split(':')[0]!
  return bare.replace(/\.$/, '')
}

/** The customer's hostname this request came in on, or null when it is one of ours. */
export function customerHost(header: string | null | undefined, appUrl?: string): string | null {
  const host = hostName(header)
  if (!host || PLATFORM_HOSTS.has(host) || host.endsWith('.localhost') || host.endsWith('.workers.dev')) return null
  try {
    if (appUrl && host === new URL(appUrl).hostname) return null
  } catch {
    /* a bad app URL changes nothing */
  }
  return host
}

/** What a customer's hostname may serve: public forms and what they need. Nothing signed-in. */
export function allowedOnCustomerHost(pathname: string): boolean {
  return pathname === '/' || pathname === '/embed.js' || pathname === '/favicon.ico' || /^\/(f|embed|api\/public|_next)\//.test(pathname)
}

/** 3 to 32 letters, digits and hyphens, not one of the reserved names. */
export function freeNameProblem(name: string): 'format' | 'reserved' | null {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(name) || name.startsWith('xn--')) return 'format'
  return RESERVED.has(name) ? 'reserved' : null
}

/** A customer's own hostname from what they typed ("https://Forms.Acme.com/x" → "forms.acme.com"), or null. */
export function ownHostname(input: string): string | null {
  const raw = input.trim().toLowerCase()
  if (!raw || /\s|@|\*/.test(raw)) return null
  let host: string
  try {
    host = new URL(/^[a-z]+:\/\//.test(raw) ? raw : `https://${raw}`).hostname.replace(/\.$/, '')
  } catch {
    return null
  }
  const labels = host.split('.')
  if (host.length > 253 || labels.length < 2 || !labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null
  // A numeric last label is an IP address; ours and reserved names are never a customer's.
  const tld = labels[labels.length - 1]!
  if (/^\d+$/.test(tld) || ['localhost', 'test', 'local', 'internal', 'invalid', 'example'].includes(tld)) return null
  if (host === FREE_BASE || host.endsWith(`.${FREE_BASE}`) || customerHost(host) === null) return null
  return isPublicSuffix(host) ? null : host
}

const TWO_LEVEL = new Set(
  ('com.ng org.ng gov.ng edu.ng net.ng name.ng sch.ng i.ng mil.ng mobi.ng com.gh edu.gh org.gh net.gh gov.gh co.uk org.uk me.uk ' +
    'gov.uk ac.uk net.uk ltd.uk plc.uk com.au net.au org.au edu.au gov.au co.za org.za web.za net.za com.br net.br org.br co.ke ' +
    'or.ke ac.ke sc.ke go.ke ne.ke me.ke com.cn net.cn org.cn gov.cn co.in net.in org.in gen.in firm.in ind.in co.tz or.tz ac.tz ' +
    'co.ug or.ug ac.ug co.rw com.eg com.et com.sl com.lr com.gm com.cm co.zm co.zw co.bw com.na co.mz com.sn co.ci com.tr com.sg ' +
    'com.my co.id or.id web.id co.kr or.kr co.jp or.jp co.nz org.nz com.mx com.ar com.co com.pe com.sa com.pk com.bd com.ph com.hk').split(' '),
)

const isPublicSuffix = (host: string) => TWO_LEVEL.has(host)

/** acme.com and acme.com.ng are roots; forms.acme.com is not. */
export function isRootDomain(host: string): boolean {
  const parts = host.split('.')
  return TWO_LEVEL.has(parts.slice(-2).join('.')) ? parts.length === 3 : parts.length === 2
}

/** The TXT record that proves a workspace controls a hostname. */
export const proofName = (hostname: string) => `_ogadesk.${hostname}`
export const proofValue = (token: string) => `ogadesk-verify=${token}`
