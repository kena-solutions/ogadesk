import { escapeAttr, escapeText, htmlToText, safeHref, safeSrc, sanitizeEmailHtml } from './html'

// The drag-and-drop email editor's document, and the one function that turns it into email html.
// Output is table-based with inline styles (what Outlook and Gmail handle) and is built only from
// escaped text and checked links, then goes through the same sanitiser as every other template.

export const FONTS = {
  sans: 'Arial,Helvetica,sans-serif',
  serif: 'Georgia,Times New Roman,serif',
  mono: 'Courier New,Courier,monospace',
} as const
export type FontKey = keyof typeof FONTS
export type Align = 'left' | 'center' | 'right'

/** Column layouts: each is the width of every column in percent. */
export const COLUMN_LAYOUTS = {
  '1': [100],
  '2': [50, 50],
  '2-1': [67, 33],
  '1-2': [33, 67],
  '3': [33, 34, 33],
  '1-1-2': [25, 25, 50],
  '4': [25, 25, 25, 25],
} as const
export type ColumnLayout = keyof typeof COLUMN_LAYOUTS
export const COLUMN_LAYOUT_IDS = Object.keys(COLUMN_LAYOUTS) as ColumnLayout[]

export interface PageStyle {
  background: string
  contentBackground: string
  width: number
  font: FontKey
  /** Titles' font; the paragraphs' font when not set. */
  headingFont?: FontKey
  textColor: string
  linkColor: string
  buttonColor: string
  buttonTextColor: string
}

export const SOCIAL = ['facebook', 'instagram', 'x', 'linkedin', 'youtube', 'tiktok', 'whatsapp'] as const
export type SocialNetwork = (typeof SOCIAL)[number]
const SOCIAL_LABEL: Record<SocialNetwork, string> = { facebook: 'Facebook', instagram: 'Instagram', x: 'X', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', whatsapp: 'WhatsApp' }

/** Every block can override its padding (px) and say where it shows. */
export interface Pad { top: number; right: number; bottom: number; left: number }
export type Show = 'desktop' | 'mobile'
export interface BlockCommon { pad?: Pad; show?: Show }

type BlockBase =
  | { id: string; type: 'title'; text: string; level: 1 | 2 | 3; align: Align; color: string }
  | { id: string; type: 'text'; text: string; html?: string; align: Align; color: string; size: number }
  | { id: string; type: 'image' | 'logo'; src: string; alt: string; href: string; width: number; align: Align }
  | { id: string; type: 'video'; src: string; alt: string; href: string; caption: string; width: number; align: Align }
  | { id: string; type: 'product'; src: string; name: string; price: string; description: string; label: string; href: string }
  | { id: string; type: 'button'; label: string; href: string; align: Align; color: string; textColor: string }
  | { id: string; type: 'social'; align: Align; items: { network: SocialNetwork; url: string }[] }
  | { id: string; type: 'navigation'; align: Align; items: { label: string; url: string }[] }
  | { id: string; type: 'html'; html: string }
  | { id: string; type: 'divider'; color: string }
  | { id: string; type: 'spacer'; height: number }
  /** A row of columns, each holding blocks (one level only: a column never holds columns). `backgrounds` is one colour per column, '' for none. */
  | { id: string; type: 'columns'; layout: ColumnLayout; cells: Block[][]; gap: number; background: string; backgrounds: string[] }

export type Block = BlockBase & BlockCommon

export type BlockType = Block['type']
export const BLOCK_TYPES: BlockType[] = ['title', 'text', 'image', 'video', 'product', 'button', 'logo', 'social', 'navigation', 'html', 'divider', 'spacer', 'columns']

export interface BlocksDoc {
  style: PageStyle
  blocks: Block[]
}

export const MAX_BLOCKS = 100

export const DEFAULT_STYLE: PageStyle = {
  background: '#f3f4f6',
  contentBackground: '#ffffff',
  width: 600,
  font: 'sans',
  textColor: '#222222',
  linkColor: '#2563eb',
  buttonColor: '#2563eb',
  buttonTextColor: '#ffffff',
}

/** Where the social icons are served from (public/email-icons). Same origin the rest of the app uses for links we hand out. */
export const EMAIL_ICON_BASE = `${(process.env.NEXT_PUBLIC_APP_URL || 'https://ogadesk.com').replace(/\/+$/, '')}/email-icons`

let counter = 0
export const newId = () => `b${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** The padding a block gets when it has no override: what blockRows writes by default. */
export function defaultPad(type: BlockType): Pad {
  if (type === 'columns') return { top: 0, right: 0, bottom: 0, left: 0 }
  const [y, x] = type === 'button' || type === 'divider' ? [12, 24] : [8, 24]
  return { top: y, right: x, bottom: y, left: x }
}

/** A new block with sensible starting content. */
export function newBlock(type: BlockType): Block {
  const id = newId()
  switch (type) {
    case 'title': return { id, type, text: 'Your headline', level: 1, align: 'left', color: '' }
    case 'text': return { id, type, text: 'Write your message here.', align: 'left', color: '', size: 16 }
    case 'image': return { id, type, src: '', alt: '', href: '', width: 100, align: 'center' }
    case 'logo': return { id, type, src: '', alt: 'Logo', href: '', width: 30, align: 'center' }
    case 'video': return { id, type, src: '', alt: '', href: 'https://', caption: 'Watch the video', width: 100, align: 'center' }
    case 'product': return { id, type, src: '', name: 'Product name', price: '', description: 'A short description.', label: 'Buy now', href: 'https://' }
    case 'button': return { id, type, label: 'Click here', href: 'https://', align: 'left', color: '', textColor: '' }
    case 'social': return { id, type, align: 'center', items: SOCIAL.map((network) => ({ network, url: '' })) }
    case 'navigation': return { id, type, align: 'center', items: [{ label: 'Home', url: 'https://' }] }
    case 'html': return { id, type, html: '<p>\n  Your HTML\n</p>' }
    case 'divider': return { id, type, color: '#e5e7eb' }
    case 'spacer': return { id, type, height: 24 }
    case 'columns': return { id, type, layout: '2', cells: [[], []], gap: 0, background: '', backgrounds: ['', ''] }
  }
}

// ---- reading what a client sent -------------------------------------------------------------------------

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\u0000/g, '').slice(0, max) : '')
const COLOR = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i
const color = (v: unknown, fallback: string) => (typeof v === 'string' && COLOR.test(v) ? v : fallback)
const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback)
const align = (v: unknown): Align => (v === 'center' || v === 'right' ? v : 'left')

/** The padding override and device choice any block may carry; anything else is dropped. */
function common(b: Record<string, unknown>): BlockCommon {
  const out: BlockCommon = {}
  const p = b.pad as Record<string, unknown> | undefined
  if (p && typeof p === 'object') out.pad = { top: num(p.top, 0, 80, 0), right: num(p.right, 0, 80, 0), bottom: num(p.bottom, 0, 80, 0), left: num(p.left, 0, 80, 0) }
  if (b.show === 'desktop' || b.show === 'mobile') out.show = b.show
  return out
}

/** Any input becomes a valid document, or null when it is not one at all. Unknown blocks are dropped. */
export function normalizeDoc(input: unknown): BlocksDoc | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as { style?: Record<string, unknown>; blocks?: unknown }
  if (!Array.isArray(raw.blocks)) return null
  const s = raw.style ?? {}
  const style: PageStyle = {
    background: color(s.background, DEFAULT_STYLE.background),
    contentBackground: color(s.contentBackground, DEFAULT_STYLE.contentBackground),
    width: num(s.width, 480, 700, DEFAULT_STYLE.width),
    font: s.font === 'serif' || s.font === 'mono' ? s.font : 'sans',
    ...(s.headingFont === 'sans' || s.headingFont === 'serif' || s.headingFont === 'mono' ? { headingFont: s.headingFont } : {}),
    textColor: color(s.textColor, DEFAULT_STYLE.textColor),
    linkColor: color(s.linkColor, DEFAULT_STYLE.linkColor),
    buttonColor: color(s.buttonColor, DEFAULT_STYLE.buttonColor),
    buttonTextColor: color(s.buttonTextColor, DEFAULT_STYLE.buttonTextColor),
  }
  let budget = MAX_BLOCKS
  const blocks = readBlocks(raw.blocks, false, () => budget > 0 && (budget--, true))
  return { style, blocks }
}

/** Blocks from untrusted input, each one cleaned. `nested` blocks (inside a column) may not be columns. `take` spends the document's block budget. */
function readBlocks(input: unknown, nested: boolean, take: () => boolean): Block[] {
  const blocks: Block[] = []
  if (!Array.isArray(input)) return blocks
  for (const item of input.slice(0, MAX_BLOCKS)) {
    if (!item || typeof item !== 'object') continue
    const b = item as Record<string, unknown>
    const id = str(b.id, 40) || newId()
    const before = blocks.length
    if (nested && b.type === 'columns') continue
    if (!take()) break
    switch (b.type) {
      case 'title': blocks.push({ id, type: 'title', text: str(b.text, 300), level: b.level === 2 ? 2 : b.level === 3 ? 3 : 1, align: align(b.align), color: color(b.color, '') }); break
      case 'text': {
        // Formatted text: the cleaned html is the content, and the plain text beside it is always read back from it.
        const html = b.html ? sanitizeEmailHtml(str(b.html, 20_000)).html : ''
        blocks.push({ id, type: 'text', text: html ? htmlToText(html).slice(0, 5000) : str(b.text, 5000), ...(html ? { html } : {}), align: align(b.align), color: color(b.color, ''), size: num(b.size, 12, 24, 16) })
        break
      }
      case 'image':
      case 'logo': blocks.push({ id, type: b.type, src: str(b.src, 500), alt: str(b.alt, 200), href: str(b.href, 500), width: num(b.width, 10, 100, b.type === 'logo' ? 30 : 100), align: align(b.align) }); break
      case 'video': blocks.push({ id, type: 'video', src: str(b.src, 500), alt: str(b.alt, 200), href: str(b.href, 500), caption: str(b.caption, 80), width: num(b.width, 10, 100, 100), align: align(b.align) }); break
      case 'product': blocks.push({ id, type: 'product', src: str(b.src, 500), name: str(b.name, 120), price: str(b.price, 40), description: str(b.description, 600), label: str(b.label, 80), href: str(b.href, 500) }); break
      case 'button': blocks.push({ id, type: 'button', label: str(b.label, 80), href: str(b.href, 500), align: align(b.align), color: color(b.color, ''), textColor: color(b.textColor, '') }); break
      case 'social': blocks.push({ id, type: 'social', align: align(b.align), items: (Array.isArray(b.items) ? b.items : []).slice(0, 10).flatMap((i: { network?: unknown; url?: unknown }) => (SOCIAL.includes(i?.network as SocialNetwork) ? [{ network: i.network as SocialNetwork, url: str(i.url, 500) }] : [])) }); break
      case 'navigation': blocks.push({ id, type: 'navigation', align: align(b.align), items: (Array.isArray(b.items) ? b.items : []).slice(0, 10).map((i: { label?: unknown; url?: unknown }) => ({ label: str(i?.label, 60), url: str(i?.url, 500) })) }); break
      case 'html': blocks.push({ id, type: 'html', html: str(b.html, 50_000) }); break
      case 'divider': blocks.push({ id, type: 'divider', color: color(b.color, '#e5e7eb') }); break
      case 'spacer': blocks.push({ id, type: 'spacer', height: num(b.height, 4, 120, 24) }); break
      case 'columns': {
        const layout = (COLUMN_LAYOUT_IDS as string[]).includes(b.layout as string) ? (b.layout as ColumnLayout) : '2'
        const n = COLUMN_LAYOUTS[layout].length
        const rawCells = Array.isArray(b.cells) ? b.cells : []
        const rawBg = Array.isArray(b.backgrounds) ? b.backgrounds : []
        blocks.push({
          id, type: 'columns', layout, gap: num(b.gap, 0, 48, 0), background: color(b.background, ''),
          cells: Array.from({ length: n }, (_, i) => readBlocks(rawCells[i], true, take)),
          backgrounds: Array.from({ length: n }, (_, i) => color(rawBg[i], '')),
        })
        break
      }
    }
    if (blocks.length > before) Object.assign(blocks[blocks.length - 1]!, common(b))
  }
  return blocks
}

// ---- writing the email -----------------------------------------------------------------------------------

const text = (s: string) => escapeText(s).replace(/\n/g, '<br>')

/**
 * One block as table rows. Empty or unsafe parts (no image address, a bad link) simply leave that part out.
 * The block's own padding and device choice are applied to its outer row, which is always the first `<tr>` / `padding:`.
 */
export function blockRows(b: Block, st: PageStyle, opts: { preview?: boolean } = {}): string {
  let rows = rawRows(b, st, opts.preview === true)
  if (!rows) return rows
  if (b.pad && b.type !== 'spacer') rows = rows.replace(/padding:[^;"]+/, `padding:${b.pad.top}px ${b.pad.right}px ${b.pad.bottom}px ${b.pad.left}px`)
  if (b.show) rows = rows.replace('<tr>', `<tr class="ogd-${b.show}">`)
  return rows
}

function rawRows(b: Block, st: PageStyle, preview: boolean): string {
  const font = FONTS[st.font]
  const cell = (inner: string, extra = '', pad = '8px 24px') => `<tr><td align="left" style="padding:${pad};${extra}">${inner}</td></tr>`
  const link = (href: string) => {
    const safe = href ? safeHref(href) : null
    return safe ? `href="${escapeAttr(safe)}"` : ''
  }
  const anchor = (href: string, inner: string, style = '') => {
    const l = link(href)
    return l ? `<a ${l} style="color:${st.linkColor};${style}">${inner}</a>` : inner
  }
  switch (b.type) {
    case 'title': {
      const size = b.level === 1 ? 28 : b.level === 2 ? 22 : 18
      return cell(`<h${b.level} style="margin:0;font-family:${FONTS[st.headingFont ?? st.font]};font-size:${size}px;line-height:1.25;font-weight:bold;color:${b.color || st.textColor};text-align:${b.align}">${text(b.text)}</h${b.level}>`)
    }
    case 'text': {
      if (b.html) {
        const body = sanitizeEmailHtml(b.html).html.replace(/<p style="/g, '<p style="margin:0 0 12px;').replace(/<p>/g, '<p style="margin:0 0 12px">')
        return cell(`<div style="font-family:${font};font-size:${b.size}px;line-height:1.55;color:${b.color || st.textColor};text-align:${b.align}">${body}</div>`)
      }
      return cell(`<p style="margin:0;font-family:${font};font-size:${b.size}px;line-height:1.55;color:${b.color || st.textColor};text-align:${b.align}">${text(b.text)}</p>`)
    }
    case 'image':
    case 'logo': {
      const src = b.src ? safeSrc(b.src) : null
      if (!src) return ''
      const img = `<img src="${escapeAttr(src)}" alt="${escapeAttr(b.alt)}" width="${b.width}%" style="max-width:100%;height:auto;border:0">`
      const linked = b.href && safeHref(b.href) ? `<a ${link(b.href)}>${img}</a>` : img
      return `<tr><td align="${b.align}" style="padding:8px 24px;font-size:0;line-height:0;text-align:${b.align}">${linked}</td></tr>`
    }
    case 'video': {
      // A picture that opens the video, with a line of text for readers whose app hides pictures.
      const src = b.src ? safeSrc(b.src) : null
      const href = b.href && safeHref(b.href)
      if (!href) return ''
      const img = src ? `<a href="${escapeAttr(href)}"><img src="${escapeAttr(src)}" alt="${escapeAttr(b.alt)}" width="${b.width}%" style="max-width:100%;height:auto;border:0"></a>` : ''
      const caption = b.caption.trim() ? `<p style="margin:8px 0 0;font-family:${font};font-size:15px;text-align:${b.align}"><a href="${escapeAttr(href)}" style="color:${st.linkColor};font-weight:bold">&#9654; ${text(b.caption)}</a></p>` : ''
      return `<tr><td align="${b.align}" style="padding:8px 24px;text-align:${b.align}">${img}${caption}</td></tr>`
    }
    case 'product': {
      const src = b.src ? safeSrc(b.src) : null
      const href = b.href && safeHref(b.href)
      const parts = [
        src ? `<img src="${escapeAttr(src)}" alt="${escapeAttr(b.name)}" width="100%" style="max-width:100%;height:auto;border:0">` : '',
        b.name.trim() ? `<p style="margin:12px 0 0;font-family:${font};font-size:18px;font-weight:bold;color:${st.textColor}">${text(b.name)}</p>` : '',
        b.price.trim() ? `<p style="margin:4px 0 0;font-family:${font};font-size:16px;color:${st.textColor}">${text(b.price)}</p>` : '',
        b.description.trim() ? `<p style="margin:8px 0 0;font-family:${font};font-size:14px;line-height:1.5;color:${st.textColor}">${text(b.description)}</p>` : '',
        href && b.label.trim() ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px"><tr><td bgcolor="${st.buttonColor}" style="background-color:${st.buttonColor};border-radius:6px;padding:10px 20px"><a href="${escapeAttr(href)}" style="font-family:${font};font-size:15px;font-weight:bold;color:${st.buttonTextColor};text-decoration:none">${text(b.label)}</a></td></tr></table>` : '',
      ].filter(Boolean)
      return parts.length ? `<tr><td align="left" style="padding:8px 24px">${parts.join('')}</td></tr>` : ''
    }
    case 'button': {
      const href = b.href && safeHref(b.href)
      // A button without a link is left out of a sent email, but the canvas shows it so a new one is not invisible.
      if ((!href && !preview) || !b.label.trim()) return ''
      const bg = b.color || st.buttonColor
      return `<tr><td align="${b.align}" style="padding:12px 24px"><table align="${b.align}" role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${bg}" style="background-color:${bg};border-radius:6px;padding:12px 24px"><a ${href ? `href="${escapeAttr(href)}"` : ''} style="font-family:${font};font-size:16px;font-weight:bold;color:${b.textColor || st.buttonTextColor};text-decoration:none">${text(b.label)}</a></td></tr></table></td></tr>`
    }
    case 'social': {
      // Round PNG icons from our own site (mail apps do not show SVG), each linking to its address.
      const icons = b.items.flatMap((i) => {
        const l = link(i.url)
        const img = `<img src="${EMAIL_ICON_BASE}/${i.network}.png" alt="${SOCIAL_LABEL[i.network]}" width="32" height="32" style="border:0;margin:0 4px;vertical-align:middle">`
        // The editor's canvas also shows icons that have no address yet; a sent email never does.
        return l ? [`<a ${l}>${img}</a>`] : preview ? [img] : []
      })
      if (!icons.length) return ''
      return cell(`<p style="margin:0;text-align:${b.align}">${icons.join('')}</p>`)
    }
    case 'navigation': {
      const links = b.items.flatMap((i) => (i.label.trim() && safeHref(i.url) ? [anchor(i.url, text(i.label), 'text-decoration:none')] : []))
      if (!links.length) return ''
      return cell(`<p style="margin:0;font-family:${font};font-size:14px;color:${st.textColor};text-align:${b.align}">${links.join(' &nbsp;|&nbsp; ')}</p>`)
    }
    case 'html':
      return cell(sanitizeEmailHtml(b.html).html)
    case 'divider':
      return cell(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${b.color};font-size:0;line-height:0;height:1px">&nbsp;</td></tr></table>`, '', '12px 24px')
    case 'spacer':
      return `<tr><td style="height:${b.height}px;font-size:0;line-height:0">&nbsp;</td></tr>`
    case 'columns': {
      const widths = COLUMN_LAYOUTS[b.layout]
      const tds = b.cells.map((cell, i) => {
        const bg = b.backgrounds[i] || ''
        const inner = cell.map((c) => blockRows(c, st, { preview })).join('')
        return `<td class="ogd-col" width="${widths[i]}%" valign="top" style="width:${widths[i]}%;padding:0 ${b.gap / 2}px;${bg ? `background-color:${bg};` : ''}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${inner || '<tr><td style="height:8px;font-size:0;line-height:0">&nbsp;</td></tr>'}</table></td>`
      })
      return `<tr><td style="padding:0;${b.background ? `background-color:${b.background};` : ''}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${tds.join('')}</tr></table></td></tr>`
    }
  }
}

/** The whole email body. A few of our own tags aside, everything in it came through an escape or a check. */
export function blocksToHtml(doc: BlocksDoc): string {
  const st = doc.style
  const rows = doc.blocks.map((b) => blockRows(b, st)).join('')
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${st.background}" style="background-color:${st.background}"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="${st.width}" cellpadding="0" cellspacing="0" border="0" bgcolor="${st.contentBackground}" style="width:100%;max-width:${st.width}px;background-color:${st.contentBackground};border-radius:8px">` +
    `<tr><td style="height:16px;font-size:0;line-height:0">&nbsp;</td></tr>${rows}<tr><td style="height:16px;font-size:0;line-height:0">&nbsp;</td></tr></table></td></tr></table>`
  )
}

/** Html that has passed the sanitiser: what is stored and sent. */
export const blocksToCleanHtml = (doc: BlocksDoc) => sanitizeEmailHtml(blocksToHtml(doc)).html
