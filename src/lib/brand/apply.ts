import { polishDoc, contrast } from '@/lib/templates/ai-polish'
import { DEFAULT_STYLE, newBlock, type Block, type BlocksDoc, type PageStyle } from '@/lib/templates/blocks'

import type { Brand } from './types'

// Putting a brand into emails: the page style, new logo and social blocks, and a sample for the Brand Library preview.

/** The page style in the brand's colours and fonts. Passed through the readability check, so a pale brand colour still gives a legible email. */
export function brandStyle(base: PageStyle, brand: Brand): PageStyle {
  const main = brand.colors[0]
  const text = brand.colors.find((c) => contrast(c, base.contentBackground) >= 7 && c !== main) ?? base.textColor
  const style: PageStyle = { ...base, font: brand.bodyFont, headingFont: brand.headingFont, textColor: text, ...(main ? { linkColor: main, buttonColor: main } : {}) }
  return polishDoc({ style, blocks: [] }).style
}

/**
 * A template that is just being started takes the brand's main colour for its buttons (their text colour is chosen so it
 * stays readable). A button with its own colour keeps it; with no brand, or no colour in it, nothing changes.
 */
export function withBrandButton(doc: BlocksDoc, brand: Brand | null | undefined): BlocksDoc {
  const main = brand?.colors[0]
  if (!main) return doc
  const { style } = polishDoc({ style: { ...doc.style, buttonColor: main }, blocks: [] })
  return { ...doc, style: { ...doc.style, buttonColor: style.buttonColor, buttonTextColor: style.buttonTextColor } }
}

/** A template still on the stock blue takes the brand's colour; a colour someone chose stays. */
export function withDefaultBrandButton(doc: BlocksDoc, brand: Brand | null | undefined): BlocksDoc {
  return doc.style.buttonColor === DEFAULT_STYLE.buttonColor ? withBrandButton(doc, brand) : doc
}

/**
 * The colour a form takes from the brand: the first one that white button text can be read on (a pale brand colour
 * is skipped). Undefined with no brand or no such colour.
 */
export function brandAccent(brand: Brand | null | undefined): string | undefined {
  return brand?.colors.find((c) => contrast('#ffffff', c) >= 2.5)
}

/** A new block started from the brand: the logo's picture, the social icons' links. Other blocks come back unchanged. */
export function blockWithBrand(block: Block, brand: Brand | null | undefined): Block {
  if (!brand) return block
  if (block.type === 'logo' && brand.logoUrl) return { ...block, src: brand.logoUrl, alt: brand.name || block.alt }
  if (block.type === 'social' && brand.social.length) return { ...block, items: brand.social.map((s) => ({ ...s })) }
  return block
}

/** A small email for the Brand Library's preview. */
export function sampleEmail(brand: Brand): BlocksDoc {
  const make = (type: Block['type'], patch: Record<string, unknown>) => ({ ...newBlock(type), ...patch }) as Block
  return {
    style: brandStyle({ ...DEFAULT_STYLE }, brand),
    blocks: [
      blockWithBrand(make('logo', { width: 30 }), brand),
      make('title', { text: 'This is your main title', align: 'center' }),
      make('text', { text: 'This is how your text will look, in your brand font and colours.', align: 'center' }),
      make('button', { label: 'Call to action', align: 'center' }),
      make('divider', {}),
      blockWithBrand(make('social', {}), brand),
    ],
  }
}
