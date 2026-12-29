import { allBlocks } from './block-tree'
import { DEFAULT_STYLE, type Align, type Block, type BlocksDoc } from './blocks'

// A deterministic last pass over what the AI wrote, so every generated email looks consistent and readable whatever the
// model chose: valid colours with enough contrast, one alignment for the copy, sane sizes and spacing. Pure.

const HEX = /^#[0-9a-f]{6}$/i

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio of two #rrggbb colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const MIN = 4.5
const valid = (v: unknown, fallback: string) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback)
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo))
const readable = (fg: string, bg: string) => (contrast(fg, bg) >= MIN ? fg : null)
const bestOn = (bg: string) => (contrast('#ffffff', bg) >= contrast('#111111', bg) ? '#ffffff' : '#111111')

export function polishDoc(doc: BlocksDoc): BlocksDoc {
  const d = DEFAULT_STYLE
  const s = { ...doc.style }
  s.background = valid(s.background, d.background)
  s.contentBackground = valid(s.contentBackground, d.contentBackground)
  s.textColor = valid(s.textColor, d.textColor)
  s.linkColor = valid(s.linkColor, d.linkColor)
  s.buttonColor = valid(s.buttonColor, d.buttonColor)
  s.buttonTextColor = valid(s.buttonTextColor, d.buttonTextColor)
  s.width = clamp(Math.round(s.width), 480, 640)
  if (!readable(s.textColor, s.contentBackground)) {
    s.textColor = d.textColor
    s.contentBackground = d.contentBackground
  }
  if (!readable(s.linkColor, s.contentBackground)) s.linkColor = readable(d.linkColor, s.contentBackground) ?? s.textColor
  if (!readable(s.buttonTextColor, s.buttonColor)) s.buttonTextColor = bestOn(s.buttonColor)

  // One alignment for the copy: the most common one among titles and text.
  const copy = allBlocks(doc.blocks).filter((b) => b.type === 'title' || b.type === 'text') as Extract<Block, { align: Align }>[]
  const count = new Map<Align, number>()
  for (const b of copy) count.set(b.align, (count.get(b.align) ?? 0) + 1)
  const align = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]

  /** `bg` is what the block sits on (the page card, or a column's own background). */
  const fix = (b: Block, bg: string): Block => {
    switch (b.type) {
      case 'title':
      case 'text': {
        const color = b.color && HEX.test(b.color) && b.color.toLowerCase() !== s.textColor && readable(b.color.toLowerCase(), bg) ? b.color.toLowerCase() : ''
        if (b.type === 'text') return { ...b, color, align: align ?? b.align, size: clamp(Math.round(b.size), 14, 18), text: b.text.replace(/\s+$/, '') }
        return { ...b, color, align: align ?? b.align }
      }
      case 'button': {
        const color = b.color && HEX.test(b.color) && b.color.toLowerCase() !== s.buttonColor ? b.color.toLowerCase() : ''
        let textColor = b.textColor && HEX.test(b.textColor) && b.textColor.toLowerCase() !== s.buttonTextColor ? b.textColor.toLowerCase() : ''
        if (!readable(textColor || s.buttonTextColor, color || s.buttonColor)) textColor = bestOn(color || s.buttonColor)
        return { ...b, color, textColor: textColor === s.buttonTextColor ? '' : textColor }
      }
      case 'divider':
        return { ...b, color: valid(b.color, '#e5e7eb') }
      case 'spacer':
        return { ...b, height: clamp(Math.round(b.height), 16, 32) }
      case 'columns': {
        const backgrounds = b.backgrounds.map((c) => (HEX.test(c) && readable(s.textColor, c.toLowerCase()) ? c.toLowerCase() : ''))
        const background = HEX.test(b.background) && readable(s.textColor, b.background.toLowerCase()) ? b.background.toLowerCase() : ''
        return { ...b, background, backgrounds, gap: clamp(Math.round(b.gap), 0, 32), cells: b.cells.map((cell, i) => cell.map((x) => fix(x, backgrounds[i] || background || s.contentBackground))) }
      }
      default:
        return b
    }
  }
  // A Columns block with nothing in it adds only empty space: drop it.
  const blocks = doc.blocks.filter((b) => b.type !== 'columns' || b.cells.some((c) => c.length > 0)).map((b) => fix(b, s.contentBackground))
  return { style: s, blocks }
}
