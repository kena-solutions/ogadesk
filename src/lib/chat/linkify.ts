// Turn http(s) links in a chat message into clickable parts. Pure; the widget renders the
// parts as React nodes (text stays text, never HTML), and only http/https URLs ever become links.

export type TextPart = { type: 'text'; text: string } | { type: 'link'; text: string; href: string }

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/gi
const TRAILING = /[.,;:!?)\]}'"]+$/

export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0
    let url = m[0]
    // Trailing punctuation belongs to the sentence, not the link; keep a closing ")" that has its "(".
    let trail = url.match(TRAILING)?.[0] ?? ''
    if (trail.includes(')') && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) trail = trail.replace(/^\)+/, '') || ''
    url = url.slice(0, url.length - trail.length)
    if (url.length <= 'https://'.length) continue
    let href: string
    try {
      const u = new URL(url)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue
      href = u.toString()
    } catch {
      continue
    }
    if (start > last) parts.push({ type: 'text', text: text.slice(last, start) })
    parts.push({ type: 'link', text: url, href })
    last = start + url.length
  }
  if (last < text.length) parts.push({ type: 'text', text: text.slice(last) })
  return parts
}
