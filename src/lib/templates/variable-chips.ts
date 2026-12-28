// A {{tag}} written as a small named chip ("First name") instead of code, in the email editor's canvas and its
// in-place text editor. Pure (safe in the browser). The stored html never holds chips: they are put on for
// showing or editing and taken off again, so what is saved and sent is still the plain {{tag}} text.

import type { Block } from './blocks'
import { htmlToText } from './html'
import { parseParamTag } from './params'
import { parseTag, ANY_TAG } from './variable-tags'

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;|\u00a0/g, ' ').replace(/&amp;/g, '&')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const human = (key: string) => {
  const words = key.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The short name a chip shows for the inside of a tag (without braces). */
export function tagLabel(inner: string): string {
  const text = decode(inner).trim()
  const param = parseParamTag(text)
  if (param) return human(param.key)
  const m = parseTag(text)
  if (!m) return text.length > 28 ? `${text.slice(0, 27)}…` : text
  switch (m.type) {
    case 'field':
      return human(m.value)
    case 'custom_field':
      return m.value
    case 'business':
      return m.value === 'name' ? 'Business name' : 'Teammate name'
    case 'datetime':
      return `Date: ${human(m.value)}`
    case 'rotate':
      return 'Rotating text'
    default:
      return text
  }
}

/** Applies `fn` to the text between tags only, never to what is inside a tag (an href may hold a {{tag}}). */
function inText(html: string, fn: (text: string) => string): string {
  return html
    .split(/(<[^>]*>)/)
    .map((part) => (part.startsWith('<') ? part : fn(part)))
    .join('')
}

const CHIP_STYLE = 'display:inline-block;background:#f3eed8;border:1px solid #d6ccb0;border-radius:6px;padding:0 6px;line-height:1.5;font-size:0.92em;color:#4b5563;pointer-events:auto;cursor:default'

/** For showing: each tag in the text becomes a chip with its real syntax as the hover text. Not for saving or sending. */
export function chipsForDisplay(html: string): string {
  return inText(html, (text) => text.replace(ANY_TAG, (_tag, inner: string) => `<span data-variable="${esc(decode(inner).trim())}" style="${CHIP_STYLE}" title="${esc(`{{ ${decode(inner).trim()} }}`)}">${esc(tagLabel(inner))}</span>`))
}

/** For the in-place editor: each tag in the text becomes the markup its `variable` node reads. */
export function chipsFromHtml(html: string): string {
  return inText(html, (text) => text.replace(ANY_TAG, (_tag, inner: string) => `<span data-variable="${esc(decode(inner).trim())}">{{${escText(decode(inner).trim())}}}</span>`))
}

/** The editor's chips written back as the plain {{tag}} text. */
export function chipsToTags(html: string): string {
  return html.replace(/<span data-variable="[^"]*">([\s\S]*?)<\/span>/g, '$1')
}

/** The chip's tag, as the editor's node keeps it, as the full {{tag}}. */
export const tagOf = (inner: string) => `{{${inner.trim()}}}`


/** The text fields of a block that can hold tags, in the order the canvas draws them. */
const TAG_FIELDS: Partial<Record<Block['type'], string[]>> = {
  title: ['text'],
  text: ['html', 'text'],
  button: ['label'],
  product: ['name', 'price', 'description', 'label'],
}

/**
 * Writes `newInner` over the nth tag (counting only tags that read `oldInner`, in drawing order) of a block.
 * A text block keeps its html and plain text together by changing the html when it has one. Returns the block
 * unchanged when there is no such tag.
 */
export function replaceNthTag(block: Block, oldInner: string, newInner: string, nth: number): Block {
  const wanted = decode(oldInner).trim()
  const fields = (TAG_FIELDS[block.type] ?? []).filter((f) => !(block.type === 'text' && f === 'text' && (block as { html?: string }).html))
  let seen = 0
  const next = { ...block } as Record<string, unknown>
  for (const f of fields) {
    const value = next[f]
    if (typeof value !== 'string') continue
    const isHtml = f === 'html'
    next[f] = value.replace(ANY_TAG, (tag, inner: string) => {
      if (decode(inner).trim() !== wanted) return tag
      return seen++ === nth ? `{{${isHtml ? escText(newInner.trim()) : newInner.trim()}}}` : tag
    })
  }
  if (seen <= nth) return block
  if (block.type === 'text' && typeof next.html === 'string') next.text = htmlToText(next.html as string).slice(0, 5000)
  return next as unknown as Block
}
