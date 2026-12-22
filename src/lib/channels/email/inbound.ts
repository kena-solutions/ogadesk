// Pure parts of receiving mail: the signature check and reading PostShiba's message.
// PostShiba's docs give the message fields but no full webhook example, so the reader is lenient.

export const MAX_SIGNATURE_AGE_SECONDS = 300
export const MAX_ATTACHMENTS = 10
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
const MAX_TEXT = 20_000

/** `X-Capsule-Signature: sha256=<hex HMAC of "timestamp.body">`. */
export async function verifySignature(input: {
  secret: string
  timestamp: string | null
  signature: string | null
  body: string
  now?: number
}): Promise<boolean> {
  const { secret, timestamp, signature, body } = input
  const match = signature?.match(/^sha256=([0-9a-f]{64})$/i)
  if (!timestamp || !match || !/^\d+$/.test(timestamp)) return false
  if (Math.abs((input.now ?? Date.now()) / 1000 - Number(timestamp)) > MAX_SIGNATURE_AGE_SECONDS) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const bytes = Uint8Array.from(match[1]!.match(/../g)!, (h) => parseInt(h, 16))
  return crypto.subtle.verify('HMAC', key, bytes, new TextEncoder().encode(`${timestamp}.${body}`))
}

export interface InboundAttachment {
  name: string
  bytes: Uint8Array
}

export interface InboundEmail {
  id: string
  fromEmail: string
  fromName: string | null
  subject: string
  text: string
  messageId: string | null
  /** Neither SPF nor DKIM vouched for the sender. */
  unverified: boolean
  /** A machine sent it (a forward of ours, an auto-reply, a bounce): never forwarded on, so mail cannot loop. */
  automated: boolean
  attachments: InboundAttachment[]
  /** Names of attachments that were not included (too big, or not sent). */
  skipped: string[]
}

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** "Ada <ada@x.com>", "ada@x.com" or { email, name }. */
export function parseAddress(value: unknown): { email: string; name: string | null } | null {
  const first = Array.isArray(value) ? value[0] : value
  const raw = typeof first === 'string' ? first : str(obj(first).email) || str(obj(first).address)
  const angle = raw.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>/)
  const email = (angle ? angle[2]! : raw).trim().toLowerCase()
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email) || email.length > 200) return null
  const name = (angle ? angle[1]! : str(obj(first).name)).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120)
  return { email, name: name || null }
}

function header(headers: unknown, name: string): string {
  const wanted = name.toLowerCase()
  if (Array.isArray(headers)) {
    for (const h of headers) {
      const [k, v] = Array.isArray(h) ? h : [obj(h).name, obj(h).value]
      if (str(k).toLowerCase() === wanted) return str(v)
    }
    return ''
  }
  const found = Object.entries(obj(headers)).find(([k]) => k.toLowerCase() === wanted)
  return str(Array.isArray(found?.[1]) ? (found![1] as unknown[])[0] : found?.[1])
}

/** Plain text only: HTML from a stranger is never rendered. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/gi, '&')
}

/** Drops the quoted history under a reply, keeping everything when that would leave nothing. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const cut = lines.findIndex((l, i) => /^On .{5,200}wrote:\s*$/.test(l) || /^-{2,}\s*Original Message\s*-{2,}/i.test(l) || (l.startsWith('>') && lines.slice(i).every((x) => x.startsWith('>') || !x.trim())))
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).join('\n').trim()
  return (kept || text.trim()).replace(/\n{3,}/g, '\n\n')
}

const authFailed = (v: unknown): boolean => /fail/i.test(typeof v === 'string' ? v : str(obj(v).result) || str(obj(v).status))
const authPassed = (v: unknown): boolean => {
  const list = Array.isArray(v) ? v : [v]
  return list.some((x) => /^pass/i.test(typeof x === 'string' ? x : str(obj(x).result) || str(obj(x).status)))
}

/** Our own forwards, auto-replies and bounces, and bulk or list mail (newsletters): nothing answers these. */
export function isAutomated(headers: unknown): boolean {
  return (
    Boolean(header(headers, 'x-ogadesk-forward')) ||
    !['', 'no'].includes(header(headers, 'auto-submitted').trim().toLowerCase()) ||
    /^(bulk|junk|list)$/i.test(header(headers, 'precedence').trim()) ||
    Boolean(header(headers, 'list-unsubscribe') || header(headers, 'list-id'))
  )
}

export function parseInboundEmail(payload: unknown): InboundEmail | null {
  const root = obj(payload)
  const m = obj(root.message ?? root.data ?? root)
  const from = parseAddress(m.from) ?? parseAddress(obj(m.envelope).mail_from)
  const id = str(m.id) || (typeof m.id === 'number' ? String(m.id) : '')
  if (!from || !id) return null

  const auth = obj(m.authentication)
  const attachments: InboundAttachment[] = []
  const skipped: string[] = []
  for (const raw of Array.isArray(m.attachments) ? m.attachments : []) {
    const a = obj(raw)
    const name = str(a.filename).replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 120) || 'attachment'
    const b64 = str(a.content_base64)
    if (!b64 || attachments.length >= MAX_ATTACHMENTS || b64.length > (MAX_ATTACHMENT_BYTES * 4) / 3 + 4) {
      skipped.push(name)
      continue
    }
    try {
      attachments.push({ name, bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) })
    } catch {
      skipped.push(name)
    }
  }

  const body = str(m.text).trim() ? str(m.text) : htmlToText(str(m.html))
  return {
    id,
    fromEmail: from.email,
    fromName: from.name,
    subject: (str(m.subject) || header(m.headers, 'subject')).replace(/[\r\n]+/g, ' ').trim().slice(0, 300),
    text: stripQuoted(body).replace(/\u0000/g, '').slice(0, MAX_TEXT),
    messageId: header(m.headers, 'message-id').trim().slice(0, 500) || null,
    automated: isAutomated(m.headers),
    unverified: authFailed(auth.spf) && !authPassed(auth.dkim) && !authPassed(auth.dmarc),
    attachments,
    skipped,
  }
}
