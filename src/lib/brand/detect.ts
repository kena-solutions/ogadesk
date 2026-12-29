import { Parser } from 'htmlparser2'

import type { FontKey, SocialNetwork } from '@/lib/templates/blocks'

// Reads a brand off a website's own html and css: name, logo candidates, colours, fonts and social links. Pure (the
// fetching is in import.ts), so it can be tested on fixtures. Nothing here is trusted: callers clean the result.

export interface Detected {
  name: string
  /** Absolute https addresses, best first. */
  logos: string[]
  colors: string[]
  headingFont: FontKey
  bodyFont: FontKey
  /** The first family named in the css, for display. */
  fontNames: { heading: string; body: string }
  social: { network: SocialNetwork; url: string }[]
}

const HOSTS: [RegExp, SocialNetwork][] = [
  [/(^|\.)(facebook|fb)\.com$/, 'facebook'], [/(^|\.)instagram\.com$/, 'instagram'], [/(^|\.)(twitter|x)\.com$/, 'x'],
  [/(^|\.)linkedin\.com$/, 'linkedin'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'], [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)(wa\.me|whatsapp\.com)$/, 'whatsapp'],
]
const SHARE = /sharer|share\?|\/share|intent\/|dialog\/|\/sharing/i

/** A link made absolute against the page, https only. */
function absolute(raw: string, base: string): string {
  if (!raw.trim()) return ''
  try {
    const u = new URL(raw.trim(), base)
    if (u.protocol === 'http:') u.protocol = 'https:'
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : ''
  } catch {
    return ''
  }
}

const hex6 = (h: string) => (h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h).toLowerCase()
const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('')}`

/** How colourful a #rrggbb is (0 grey, 1 vivid). */
function saturation(h: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  return max === 0 ? 0 : (max - min) / max
}
const lightness = (h: string) => [1, 3, 5].reduce((s, i) => s + parseInt(h.slice(i, i + 2), 16), 0) / 765

function colorsIn(css: string): string[] {
  const out: string[] = []
  for (const m of css.matchAll(/#([0-9a-f]{3}|[0-9a-f]{6})\b/gi)) out.push(hex6(`#${m[1]}`))
  for (const m of css.matchAll(/rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/gi)) out.push(toHex(Number(m[1]), Number(m[2]), Number(m[3])))
  return out
}

function family(css: string, selectors: string[]): string {
  for (const sel of selectors) {
    const m = new RegExp(`(?:^|[}\\s,])${sel}\\s*(?:,[^{}]*)?\\{[^}]*?font-family:\\s*([^;}]+)`, 'i').exec(css)
    if (m) return m[1]!.split(',')[0]!.replace(/["']/g, '').trim().slice(0, 60)
  }
  return ''
}
const kind = (name: string): FontKey => (/mono|courier|consolas|menlo|code/i.test(name) ? 'mono' : /(^|[^-\w])(serif|georgia|times|garamond|merriweather|playfair|lora|cambria|baskerville|palatino)/i.test(name) && !/sans/i.test(name) ? 'serif' : 'sans')

export function detectBrand(html: string, pageUrl: string, stylesheets: string[] = []): Detected {
  const meta = new Map<string, string>()
  const links: { rel: string; href: string; sizes: string }[] = []
  const imgs: { src: string; hint: string; inHeader: boolean; index: number }[] = []
  const anchors: string[] = []
  const inline: string[] = []
  let title = ''
  let inTitle = false
  let inStyle = false
  let header = 0
  const styleText: string[] = []
  const stack: boolean[] = []

  const parser = new Parser({
    onopentag(name, a) {
      const isHeader = name === 'header' || name === 'nav' || /\b(header|navbar|masthead|site-top)\b/i.test(`${a.class ?? ''} ${a.id ?? ''}`)
      stack.push(isHeader)
      if (isHeader) header++
      if (name === 'meta') meta.set((a.property ?? a.name ?? '').toLowerCase(), a.content ?? '')
      else if (name === 'link') links.push({ rel: (a.rel ?? '').toLowerCase(), href: a.href ?? '', sizes: a.sizes ?? '' })
      else if (name === 'img') {
        const src = a['data-src'] || a.src || ''
        if (src && !src.startsWith('data:')) imgs.push({ src, hint: `${a.class ?? ''} ${a.id ?? ''} ${a.alt ?? ''} ${src}`, inHeader: header > 0, index: imgs.length })
      } else if (name === 'a' && a.href) anchors.push(a.href)
      else if (name === 'title') inTitle = true
      else if (name === 'style') inStyle = true
      if (a.style) inline.push(a.style)
    },
    ontext(t) {
      if (inTitle) title += t
      if (inStyle) styleText.push(t)
    },
    onclosetag(name) {
      if (stack.pop()) header--
      if (name === 'title') inTitle = false
      if (name === 'style') inStyle = false
    },
  }, { decodeEntities: true })
  parser.write(html.slice(0, 600_000))
  parser.end()

  const css = [...styleText, ...stylesheets].join('\n').slice(0, 1_000_000)

  // ---- logo candidates, best first
  const scored: { url: string; score: number }[] = []
  for (const i of imgs) {
    const url = absolute(i.src, pageUrl)
    if (!url) continue
    const looksLogo = /logo/i.test(i.hint)
    if (!looksLogo && !(i.inHeader && i.index < 3)) continue
    scored.push({ url, score: (looksLogo ? 10 : 0) + (i.inHeader ? 3 : 0) - i.index * 0.1 })
  }
  for (const l of links) {
    const url = absolute(l.href, pageUrl)
    if (!url) continue
    if (/apple-touch-icon/.test(l.rel)) scored.push({ url, score: 4 })
    else if (/\bicon\b/.test(l.rel)) scored.push({ url, score: 2 + (parseInt(l.sizes, 10) >= 128 ? 1 : 0) })
  }
  const og = absolute(meta.get('og:image') ?? '', pageUrl)
  if (og) scored.push({ url: og, score: 1 })
  const logos = [...new Map(scored.sort((a, b) => b.score - a.score).map((s) => [s.url, s.url])).values()].slice(0, 8)

  // ---- colours
  const named = new Set<string>()
  const theme = meta.get('theme-color')
  if (theme) colorsIn(theme).forEach((c) => named.add(c))
  for (const m of css.matchAll(/--[\w-]*(?:primary|brand|accent|main|theme)[\w-]*\s*:\s*([^;}]+)/gi)) colorsIn(m[1]!).forEach((c) => named.add(c))
  const freq = new Map<string, number>()
  for (const c of colorsIn(`${css}\n${inline.join(';')}`)) freq.set(c, (freq.get(c) ?? 0) + 1)
  const byFreq = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c)
  const vivid = (c: string) => saturation(c) > 0.2 && lightness(c) > 0.08 && lightness(c) < 0.95
  const colors = [...new Set([...[...named].filter(vivid), ...byFreq.filter(vivid)])].slice(0, 4)
  const dark = byFreq.find((c) => saturation(c) < 0.3 && lightness(c) < 0.25) ?? '#111111'
  colors.push(dark, '#ffffff')

  // ---- fonts
  const headingName = family(css, ['h1', 'h2', 'h3'])
  const bodyName = family(css, ['body', 'html', 'p'])

  // ---- social links
  const seen = new Set<SocialNetwork>()
  const social: Detected['social'] = []
  for (const href of anchors) {
    const url = absolute(href, pageUrl)
    if (!url || SHARE.test(url)) continue
    const host = new URL(url).hostname.toLowerCase()
    const net = HOSTS.find(([re]) => re.test(host))?.[1]
    if (!net || seen.has(net)) continue
    const path = new URL(url).pathname
    if (path.length < 2 && net !== 'whatsapp') continue // the network's home page, not the business's page
    seen.add(net)
    social.push({ network: net, url })
  }

  const name = (meta.get('og:site_name') || title.split(/\s[|\-–—]\s/)[0] || '').replace(/\s+/g, ' ').trim().slice(0, 80)
  return { name, logos, colors, headingFont: kind(headingName || bodyName), bodyFont: kind(bodyName), fontNames: { heading: headingName || bodyName, body: bodyName }, social }
}

/** The stylesheet addresses a page links to (at most `max`), absolute and https. */
export function stylesheetLinks(html: string, pageUrl: string, max = 2): string[] {
  const out: string[] = []
  for (const m of html.slice(0, 600_000).matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0]
    if (!/rel\s*=\s*["']?stylesheet/i.test(tag)) continue
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    const url = href ? absolute(href, pageUrl) : ''
    if (url && !out.includes(url)) out.push(url)
    if (out.length >= max) break
  }
  return out
}
