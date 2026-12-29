import { Parser } from 'htmlparser2'

// Email html from the editors: one allow-list pass that every template goes through before it is saved.
// Anything not listed is dropped, so scripts, frames, forms, event handlers, javascript: links and external
// stylesheets can never reach a stored template or a sent email.

export const MAX_HTML_BYTES = 200_000

const TAGS = new Set([
  'a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'hr', 'img', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'colgroup', 'col', 'center', 'pre', 'code', 'small', 'sub', 'sup', 'mark',
])
const VOID = new Set(['br', 'hr', 'img', 'col'])
/** These are removed together with everything inside them. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'svg', 'math', 'head', 'title', 'noscript', 'template', 'textarea', 'select', 'button', 'applet', 'audio', 'video', 'canvas', 'map'])
const GLOBAL_ATTRS = new Set(['align', 'valign', 'width', 'height', 'bgcolor', 'colspan', 'rowspan', 'cellpadding', 'cellspacing', 'border', 'dir', 'lang', 'title', 'role'])
const STYLE_PROPS = new Set([
  'color', 'background-color', 'background', 'font', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-align', 'text-decoration',
  'text-transform', 'line-height', 'letter-spacing', 'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-color', 'border-style', 'border-width', 'border-radius', 'border-collapse', 'border-spacing', 'width', 'max-width', 'min-width',
  'height', 'vertical-align', 'white-space', 'word-break', 'list-style-type', 'direction',
])

/** The classes the editor's "Show on" choice writes; the sanitiser keeps exactly these and drops every other class. */
export const DEVICE_CLASSES = ['ogd-desktop', 'ogd-mobile', 'ogd-col'] as const
/** The one stylesheet that makes them work, added where the final email is put together. */
export const DEVICE_CSS = '@media (max-width:480px){.ogd-desktop{display:none!important}}@media (min-width:481px){.ogd-mobile{display:none!important}}@media (max-width:480px){.ogd-col{display:block!important;width:100%!important}}'
/** Puts the device stylesheet in front of an email that uses it (and leaves every other email alone). */
export const withDeviceCss = (html: string): string => (html.includes('ogd-') ? `<style>${DEVICE_CSS}</style>${html}` : html)

export const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;')

function safeStyle(style: string): string {
  const out: string[] = []
  for (const part of style.split(';')) {
    const i = part.indexOf(':')
    if (i < 0) continue
    const prop = part.slice(0, i).trim().toLowerCase()
    const value = part.slice(i + 1).trim()
    if (!STYLE_PROPS.has(prop) || !value || value.length > 200) continue
    if (/url\s*\(|expression|javascript|@import|behavior|binding|[<>\\{}]/i.test(value)) continue
    out.push(`${prop}:${value}`)
  }
  return out.join(';')
}

/** http, https, mailto and tel only; a link is never a script. */
export function safeHref(href: string): string | null {
  const v = href.replace(/[\u0000-\u0020]+/g, '').trim()
  if (/^(https?:\/\/[^\s/]|mailto:[^\s]|tel:[^\s])/i.test(v)) return href.trim()
  return null
}

export function safeSrc(src: string): string | null {
  const v = src.trim()
  return /^https:\/\//i.test(v) ? v : null
}

export interface CleanHtml {
  html: string
  links: string[]
}

export function sanitizeEmailHtml(input: string): CleanHtml {
  let out = ''
  const links: string[] = []
  const open: string[] = []
  let skip: { tag: string; depth: number } | null = null

  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (skip) {
          if (name === skip.tag) skip.depth++
          return
        }
        if (DROP_WITH_CONTENT.has(name)) {
          if (!VOID.has(name)) skip = { tag: name, depth: 1 }
          return
        }
        if (!TAGS.has(name)) return
        let tag = `<${name}`
        const style = attrs.style ? safeStyle(attrs.style) : ''
        if (style) tag += ` style="${escapeAttr(style)}"`
        const device = (attrs.class ?? '').split(/\s+/).filter((c) => (DEVICE_CLASSES as readonly string[]).includes(c))
        if (device.length) tag += ` class="${device.join(' ')}"`
        for (const [key, value] of Object.entries(attrs)) {
          if (GLOBAL_ATTRS.has(key) && /^[\w\s%#.,-]{0,80}$/.test(value)) tag += ` ${key}="${escapeAttr(value)}"`
        }
        if (name === 'a') {
          const href = attrs.href ? safeHref(attrs.href) : null
          if (href) {
            tag += ` href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer"`
            if (/^https?:/i.test(href) && !links.includes(href)) links.push(href)
          }
        }
        if (name === 'img') {
          const src = attrs.src ? safeSrc(attrs.src) : null
          if (!src) return
          tag += ` src="${escapeAttr(src)}" alt="${escapeAttr((attrs.alt ?? '').slice(0, 200))}"`
        }
        out += `${tag}>`
        if (!VOID.has(name)) open.push(name)
      },
      ontext(text) {
        if (!skip) out += escapeText(text)
      },
      onclosetag(name) {
        if (skip) {
          if (name === skip.tag && --skip.depth === 0) skip = null
          return
        }
        if (!TAGS.has(name) || VOID.has(name)) return
        const at = open.lastIndexOf(name)
        if (at < 0) return
        while (open.length > at) out += `</${open.pop()}>`
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  )
  parser.write(input)
  parser.end()
  while (open.length) out += `</${open.pop()}>`
  return { html: out, links }
}

const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'tr', 'table', 'hr', 'br', 'pre', 'center'])

/** The plain-text part and the text the safety check reads: tags gone, links written out. */
export function htmlToText(html: string): string {
  let out = ''
  let href: string | null = null
  let linkText = ''
  let skip = 0
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (DROP_WITH_CONTENT.has(name)) skip++
        if (skip) return
        if (name === 'li') out += '\n- '
        else if (name === 'td' || name === 'th') out += out.endsWith('\n') || !out ? '' : ' '
        else if (BLOCK.has(name)) out += '\n'
        if (name === 'a') {
          href = attrs.href && /^https?:/i.test(attrs.href) ? attrs.href : null
          linkText = ''
        }
        if (name === 'img' && attrs.alt) out += attrs.alt
      },
      ontext(text) {
        if (skip) return
        out += text
        if (href !== null) linkText += text
      },
      onclosetag(name) {
        if (DROP_WITH_CONTENT.has(name) && skip) skip--
        if (skip) return
        if (name === 'a' && href && linkText.trim() !== href) out += ` (${href})`
        if (name === 'a') href = null
        if (BLOCK.has(name) && name !== 'br' && name !== 'li') out += '\n'
      },
    },
    { decodeEntities: true },
  )
  parser.write(html)
  parser.end()
  return out
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Plain text typed by a person, as html paragraphs. */
export function textToHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeText(p).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

const FORMAT_BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col', 'center', 'section', 'header', 'footer', 'article', 'body', 'head', 'html', 'hr', 'br'])
const FORMAT_RAW = new Set(['pre', 'script', 'style', 'textarea'])
const FORMAT_VOID = new Set(['br', 'hr', 'img', 'col', 'input', 'meta', 'link', 'area', 'base', 'wbr'])

/**
 * Lays html out for reading: one block tag per line, two spaces per level, inline tags kept with their text.
 * Tags are copied as written (attributes untouched); only the whitespace between things changes, and `<pre>`,
 * `<script>`, `<style>` content is left alone. Formatting twice gives the same result.
 */
export function formatHtml(input: string): string {
  const lines: string[] = []
  let cur = ''
  let depth = 0
  let raw: { tag: string; depth: number } | null = null
  const pad = () => '  '.repeat(Math.max(0, depth))
  const flush = () => {
    const t = cur.trim()
    if (t) lines.push(pad() + t)
    cur = ''
  }
  const parser = new Parser(
    {
      onopentag(name) {
        const tag = input.slice(parser.startIndex, parser.endIndex + 1)
        if (raw) {
          cur += tag
          if (name === raw.tag) raw.depth++
          return
        }
        if (FORMAT_RAW.has(name)) {
          flush()
          raw = { tag: name, depth: 1 }
          cur = tag
          return
        }
        if (FORMAT_BLOCK.has(name)) {
          flush()
          lines.push(pad() + tag)
          if (!FORMAT_VOID.has(name)) depth++
          return
        }
        cur += tag
      },
      ontext(text) {
        cur += raw ? text : text.replace(/\s+/g, ' ')
      },
      onclosetag(name, implied) {
        // An end tag the writer left out is not written either.
        if (implied) return
        const tag = input.slice(parser.startIndex, parser.endIndex + 1)
        if (raw) {
          cur += tag
          if (name === raw.tag && --raw.depth === 0) {
            lines.push(pad() + cur)
            cur = ''
            raw = null
          }
          return
        }
        if (FORMAT_BLOCK.has(name) && !FORMAT_VOID.has(name)) {
          flush()
          depth--
          lines.push(pad() + tag)
          return
        }
        if (!FORMAT_VOID.has(name)) cur += tag
      },
      oncomment(data) {
        if (raw) cur += `<!--${data}-->`
        else {
          flush()
          lines.push(`${pad()}<!--${data}-->`)
        }
      },
    },
    { decodeEntities: false, lowerCaseTags: true, lowerCaseAttributeNames: false },
  )
  parser.write(input)
  parser.end()
  if (raw) lines.push(pad() + cur)
  else flush()
  return lines.join('\n')
}
