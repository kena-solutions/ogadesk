// Turns what a customer typed into the shared email a campaign sends: html + text + subject, written as
// PostShiba Liquid templates ({{ name }} ...) so one request can carry a thousand recipients.
// Customer text is escaped and any other Liquid-looking text is made harmless, so the only things that
// can change per person are the variables below.

export const CAMPAIGN_VARIABLES = ['name', 'first_name', 'email'] as const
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

export function buildEmail(input: { subject: string; body: string; businessName: string; siteUrl: string }): BuiltEmail {
  const body = input.body.replace(/\r\n?/g, '\n').trim()
  const links = findLinks(body)
  const trackBase = `${input.siteUrl}/api/channels/email/c/{{ t }}`
  const paragraphs = body.split(/\n{2,}/)

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222">',
    ...paragraphs.map((p) => `<p style="margin:0 0 14px">${paragraphHtml(p, trackBase, links)}</p>`),
    `<p style="margin:24px 0 0;font-size:12px;color:#777">${defang(escapeHtml(input.businessName))} &middot; <a href="{{ unsubscribe_url }}" style="color:#777">Unsubscribe</a></p>`,
    `<img src="${input.siteUrl}/api/channels/email/o/{{ t }}" width="1" height="1" alt="" style="display:none">`,
    '</div>',
  ].join('')

  const text = `${defangText(body)}\n\n--\n${defangText(input.businessName)}\nUnsubscribe: {{ unsubscribe_url }}`
  const subject = defangText(input.subject.replace(/[\r\n]+/g, ' ').trim()).slice(0, 200)
  return { subject, html, text, links }
}

/** The values one recipient fills in. Any name part may be missing. */
export function recipientVariables(contact: { name?: string | null; email?: string | null }, extra: { t: string; unsubscribe_url: string }): Record<string, string> {
  const name = (contact.name ?? '').trim()
  return { name, first_name: name.split(/\s+/)[0] ?? '', email: contact.email ?? '', ...extra }
}
