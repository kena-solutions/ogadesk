import { brandingUrl } from '@/lib/branding-link'
import { withDeviceCss } from '@/lib/templates/html'
import { ANY_TAG, parseTag, tagKey } from '@/lib/templates/variable-tags'
import { VARIABLE_TAG_SOURCE } from '@/lib/templates/variables'

// Turns what a customer typed into the shared email a campaign sends: html + text + subject, written as
// PostShiba Liquid templates ({{ name }} ...) so one request can carry a thousand recipients.
// Customer text is escaped and any other Liquid-looking text is made harmless, so the only things that
// can change per person are the variables below.

export const CAMPAIGN_VARIABLES = ['name', 'first_name', 'email', 'phone'] as const
export type CampaignVariable = (typeof CAMPAIGN_VARIABLES)[number]

const VARIABLE = new RegExp(`\\{\\{\\s*(${CAMPAIGN_VARIABLES.join('|')})\\s*\\}\\}`, 'g')
const URL_RE = /https?:\/\/[^\s<>"']+/g

export interface BuiltEmail {
  subject: string
  html: string
  text: string
  /** The links found in the body, in order. A tracked click points at an index in this list. */
  links: string[]
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Braces become entities / spaced so Liquid never sees a tag or output the customer did not mean. */
const defang = (s: string) => s.replace(/\{/g, '&#123;')
/** Plain text: Liquid openers are spaced apart, except our own variables, which are rewritten as Liquid. */
const defangText = (s: string) =>
  s.split(VARIABLE).map((part, i) => (i % 2 === 1 ? `{{ ${part} }}` : part.replace(/\{([{%#])/g, '{ $1'))).join('')

/** Trailing punctuation is not part of a link. */
function splitTrailing(url: string): [string, string] {
  const m = url.match(/[.,;:!?)\]]+$/)
  return m ? [url.slice(0, -m[0].length), m[0]] : [url, '']
}

export function findLinks(body: string): string[] {
  const seen: string[] = []
  for (const m of body.matchAll(URL_RE)) {
    const [url] = splitTrailing(m[0])
    if (url && !seen.includes(url)) seen.push(url)
  }
  return seen
}

/** One paragraph of customer text as html, with variables and tracked links. */
function paragraphHtml(text: string, trackBase: string, links: string[]): string {
  let out = ''
  let last = 0
  const pieces: { at: number; end: number; html: string }[] = []
  for (const m of text.matchAll(VARIABLE)) pieces.push({ at: m.index!, end: m.index! + m[0].length, html: `{{ ${m[1]} | escape }}` })
  for (const m of text.matchAll(URL_RE)) {
    const [url, rest] = splitTrailing(m[0])
    const i = links.indexOf(url)
    if (i < 0 || !url) continue
    pieces.push({ at: m.index!, end: m.index! + url.length, html: `<a href="${trackBase}/${i}">${defang(escapeHtml(url))}</a>` })
    void rest
  }
  pieces.sort((a, b) => a.at - b.at)
  for (const p of pieces) {
    if (p.at < last) continue // overlapping (a variable inside a link): the earlier wins
    out += defang(escapeHtml(text.slice(last, p.at))) + p.html
    last = p.end
  }
  out += defang(escapeHtml(text.slice(last)))
  return out.replace(/\n/g, '<br>')
}

/** "Powered by OgaDesk", under the unsubscribe line. Its link is not one of the campaign's tracked links. */
export function brandingFooter(siteUrl: string): { html: string; text: string } {
  const url = brandingUrl('email', siteUrl)
  return {
    html: `<p style="margin:8px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#999;text-align:center">Powered by <a href="${escapeHtml(url)}" style="color:#999;font-weight:bold">OgaDesk</a></p>`,
    text: `\nPowered by OgaDesk: ${url}`,
  }
}

export function buildEmail(input: { subject: string; body: string; businessName: string; siteUrl: string; branding?: boolean }): BuiltEmail {
  const brand = input.branding ? brandingFooter(input.siteUrl) : { html: '', text: '' }
  const body = input.body.replace(/\r\n?/g, '\n').trim()
  const links = findLinks(body)
  const trackBase = `${input.siteUrl}/api/channels/email/c/{{ t }}`
  const paragraphs = body.split(/\n{2,}/)

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222">',
    ...paragraphs.map((p) => `<p style="margin:0 0 14px">${paragraphHtml(p, trackBase, links)}</p>`),
    `<p style="margin:24px 0 0;font-size:12px;color:#777">${defang(escapeHtml(input.businessName))} &middot; <a href="{{ unsubscribe_url }}" style="color:#777">Unsubscribe</a></p>`,
    brand.html,
    `<img src="${input.siteUrl}/api/channels/email/o/{{ t }}" width="1" height="1" alt="" style="display:none">`,
    '</div>',
  ].join('')

  const text = `${defangText(body)}\n\n--\n${defangText(input.businessName)}\nUnsubscribe: {{ unsubscribe_url }}${brand.text}`
  const subject = defangText(input.subject.replace(/[\r\n]+/g, ' ').trim()).slice(0, 200)
  return { subject, html, text, links }
}

/** The values one recipient fills in. Any name part may be missing. */
export function recipientVariables(contact: { name?: string | null; email?: string | null; phone?: string | null }, extra: { t: string; unsubscribe_url: string }): Record<string, string> {
  const name = (contact.name ?? '').trim()
  return { name, first_name: name.split(/\s+/)[0] ?? '', email: contact.email ?? '', phone: contact.phone ?? '', ...extra }
}

// ---- campaigns made from a designed template ------------------------------------------------------------------

const decode = (s: string) => s.replace(/&#123;/g, '{').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')

/**
 * Our variable tags become Liquid; every other brace is made harmless, so a template can never inject Liquid
 * of its own. In html the value is escaped on the way out, in text it is not. A rich tag (custom field, date,
 * rotation...) becomes a plain variable that loadSmartValues fills for each person.
 */
export function toLiquid(source: string, mode: 'html' | 'text'): string {
  const neutral = (s: string) => (mode === 'html' ? s.replace(/\{/g, '&#123;') : s.replace(/\{([{%#])/g, '{ $1'))
  const escape = mode === 'html' ? ' | escape' : ''
  const basic = new RegExp(`^${VARIABLE_TAG_SOURCE}$`)
  let out = ''
  let last = 0
  for (const m of source.matchAll(ANY_TAG)) {
    const own = m[0].match(basic)
    let liquid: string
    if (own) liquid = `{{ ${own[1]}${own[2] !== undefined ? ` | default: "${own[2]}"` : ''}${escape} }}`
    else if (parseTag(m[1]!)) liquid = `{{ ${tagKey(m[1]!)}${escape} }}`
    else continue
    out += neutral(source.slice(last, m.index)) + liquid
    last = m.index + m[0].length
  }
  return out + neutral(source.slice(last))
}

const hiddenPreheader = (text: string) => (text ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${toLiquid(escapeHtml(text), 'html')}</div>` : '')

/**
 * The shared email of a campaign made from a template: the template's html with tracked links, the unsubscribe
 * footer and the open pixel added, as Liquid. `links` is the tracked list, in the order the links appear.
 */
export function buildTemplateEmail(input: { subject: string; html: string; text: string; previewText?: string; businessName: string; siteUrl: string; branding?: boolean }): BuiltEmail {
  const brand = input.branding ? brandingFooter(input.siteUrl) : { html: '', text: '' }
  const links: string[] = []
  const trackBase = `${input.siteUrl}/api/channels/email/c/{{ t }}`
  const body = toLiquid(input.html, 'html').replace(/(<a\b[^>]*?\shref=")([^"]*)(")/gi, (whole, open: string, href: string, close: string) => {
    const url = decode(href)
    if (!/^https?:\/\//i.test(url)) return whole
    let i = links.indexOf(url)
    if (i < 0) i = links.push(url) - 1
    return `${open}${trackBase}/${i}${close}`
  })
  const footer = `<p style="margin:24px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#777;text-align:center">${toLiquid(escapeHtml(input.businessName), 'html')} &middot; <a href="{{ unsubscribe_url }}" style="color:#777">Unsubscribe</a></p>`
  const pixel = `<img src="${input.siteUrl}/api/channels/email/o/{{ t }}" width="1" height="1" alt="" style="display:none">`
  const html = withDeviceCss(`${hiddenPreheader(input.previewText ?? '')}${body}${footer}${brand.html}${pixel}`)
  const text = `${toLiquid(input.text, 'text')}\n\n--\n${defangText(input.businessName)}\nUnsubscribe: {{ unsubscribe_url }}${brand.text}`
  const subject = toLiquid(input.subject.replace(/[\r\n]+/g, ' ').trim(), 'text').slice(0, 300)
  return { subject, html, text, links }
}

/**
 * Fills the Liquid we write ({{ x }}, | default: "y", | escape) for one person, for sends that go out one at a
 * time. Anything else is left as it is, which is already harmless.
 */
export function renderLiquid(source: string, vars: Record<string, string>): string {
  return source.replace(/\{\{\s*([a-z_]+)((?:\s*\|\s*(?:default:\s*"[^"]*"|escape))*)\s*\}\}/g, (_, name: string, filters: string) => {
    let value = vars[name] ?? ''
    const fallback = filters.match(/default:\s*"([^"]*)"/)
    if (!value.trim() && fallback) value = fallback[1]!
    return /\|\s*escape/.test(filters) ? escapeHtml(value) : value
  })
}
