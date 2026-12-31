// Pure rules for hostnames, shared by the middleware (edge), the server and the settings screen.

/** Our own domain: nothing under it is ever a customer's. */
export const BASE_DOMAIN = 'ogadesk.com'

const PLATFORM_HOSTS = new Set([
  'ogadesk.com',
  'www.ogadesk.com',
  'ogadesk.dataslid.com.ng',
  'wacrm.dataslid.com.ng',
  'localhost',
  '127.0.0.1',
  '[::1]',
])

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
  return pathname === '/embed.js' || pathname === '/favicon.ico' || /^\/(f|embed|api\/public|_next)\//.test(pathname)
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
  if (host === BASE_DOMAIN || host.endsWith(`.${BASE_DOMAIN}`) || customerHost(host) === null) return null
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

/** The domain registered at the provider: forms.acme.com.ng → acme.com.ng. */
export function registeredDomain(host: string): string {
  const parts = host.split('.')
  return parts.slice(TWO_LEVEL.has(parts.slice(-2).join('.')) ? -3 : -2).join('.')
}

/** A record's name as DNS providers ask for it, without the registered domain ("@" for the domain itself). */
export function relativeName(name: string, host: string): string {
  const base = registeredDomain(host)
  return name === base ? '@' : name.endsWith(`.${base}`) ? name.slice(0, -base.length - 1) : name
}

/** The TXT record that proves a workspace controls a hostname. */
export const proofName = (hostname: string) => `_ogadesk.${hostname}`
export const proofValue = (token: string) => `ogadesk-verify=${token}`

/** Paths on a customer's domain that are not a form's to take. */
const RESERVED_PATHS = new Set(['f', 'embed', 'api', '_next', 'domain-home'])

/** A form's path from what was typed ("Contact Us/" → "/contact-us"), or null. A form may always keep its own /f/ path. */
export function formPath(input: string, publicId?: string): string | null {
  const raw = input.trim()
  if (publicId && raw === `/f/${publicId}`) return raw
  const parts = raw.toLowerCase().split('/').map((p) => p.trim().replace(/\s+/g, '-')).filter(Boolean)
  if (!parts.length) return '/'
  const path = `/${parts.join('/')}`
  return path.length <= 100 && parts.every((p) => /^[a-z0-9_-]+$/.test(p)) && !RESERVED_PATHS.has(parts[0]!) ? path : null
}

/** "/" while it is free on the domain, otherwise the form's name (then -2, -3…). */
export function suggestPath(taken: Iterable<string>, formName: string): string {
  const used = new Set(taken)
  if (!used.has('/')) return '/'
  const slug = formName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  const base = formPath(slug) && slug ? slug : 'form'
  let path = `/${base}`
  for (let n = 2; used.has(path); n++) path = `/${base}-${n}`
  return path
}
