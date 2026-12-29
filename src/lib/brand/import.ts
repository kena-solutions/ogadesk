import type { SupabaseClient } from '@supabase/supabase-js'

import { EmailDomainError } from '@/lib/channels/email/domains'
import { MAX_IMAGE_BYTES, sniffImage, uploadTemplateImage } from '@/lib/templates/image-upload'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'

import { detectBrand, stylesheetLinks } from './detect'
import { cleanBrand } from './store'
import type { Brand } from './types'

// "Detect brand from a website": fetch the page (and a couple of its stylesheets and logo candidates) the way the
// knowledge-base crawler does: every hop, redirects included, must be a public address; short timeouts; byte caps.

const MAX_HOPS = 4
const MAX_PAGE_BYTES = 600_000
const TIMEOUT_MS = 8_000

export interface Fetched { url: string; contentType: string; bytes: Uint8Array }
export type Getter = (url: string, maxBytes: number) => Promise<Fetched>
type Check = (url: string) => Promise<boolean>

export const publicGet = (check: Check = isDeliverableUrl, doFetch: typeof fetch = fetch): Getter => async (start, maxBytes) => {
  let url = start
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      throw new EmailDomainError('invalid', 400)
    }
    if (u.protocol !== 'https:' || u.username || u.password || !(await check(u.toString()))) throw new EmailDomainError('blocked', 400)
    const res = await doFetch(u.toString(), { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BrandReader/1.0)', Accept: '*/*' } })
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location')
      if (!next) throw new EmailDomainError('unreachable', 502)
      url = new URL(next, u).toString()
      continue
    }
    if (!res.ok) throw new EmailDomainError('unreachable', 502)
    const declared = Number(res.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > maxBytes) throw new EmailDomainError('too_large', 413)
    const reader = res.body?.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (reader) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new EmailDomainError('too_large', 413)
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(size)
    let at = 0
    for (const c of chunks) (bytes.set(c, at), (at += c.byteLength))
    return { url: u.toString(), contentType: res.headers.get('content-type') ?? '', bytes }
  }
  throw new EmailDomainError('unreachable', 502)
}

/** What someone typed as a website, as an https address (https is assumed when no scheme is typed). */
export function websiteUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const raw = input.trim().slice(0, 300)
  if (!raw) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || !u.hostname.includes('.')) return null
    u.protocol = 'https:'
    u.hash = ''
    return u.toString()
  } catch {
    return null
  }
}

const text = (b: Uint8Array) => new TextDecoder().decode(b)

/** The brand a website shows. The logo is copied into our own storage so emails never load it from the site. Nothing is saved. */
export async function importBrand(db: SupabaseClient, accountId: string, input: unknown, deps: { get?: Getter; upload?: (blob: Blob) => Promise<string> } = {}): Promise<Brand> {
  const start = websiteUrl(input)
  if (!start) throw new EmailDomainError('invalid', 400)
  const get = deps.get ?? publicGet()
  const upload = deps.upload ?? ((blob: Blob) => uploadTemplateImage(db, accountId, blob))

  const page = await get(start, MAX_PAGE_BYTES)
  const html = text(page.bytes)
  const sheets = await Promise.all(stylesheetLinks(html, page.url).map((u) => get(u, MAX_PAGE_BYTES).then((r) => text(r.bytes), () => '')))
  const found = detectBrand(html, page.url, sheets)

  let logoUrl = ''
  for (const candidate of found.logos.slice(0, 5)) {
    try {
      const img = await get(candidate, MAX_IMAGE_BYTES)
      if (!sniffImage(img.bytes)) continue
      logoUrl = await upload(new Blob([img.bytes as BlobPart]))
      break
    } catch {
      // try the next candidate
    }
  }
  return cleanBrand({ website: new URL(page.url).origin + '/', name: found.name, logoUrl, colors: found.colors, headingFont: found.headingFont, bodyFont: found.bodyFont, social: found.social })
}
