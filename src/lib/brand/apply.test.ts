import { describe, expect, it } from 'vitest'

import { contrast } from '@/lib/templates/ai-polish'
import { DEFAULT_STYLE, newBlock } from '@/lib/templates/blocks'

import { withBrandButton } from './apply'
import type { Brand } from './types'

const brand = (colors: string[]) => ({ name: 'Acme', logoUrl: null, colors, bodyFont: 'sans', headingFont: 'sans', social: [] }) as unknown as Brand
const doc = { style: DEFAULT_STYLE, blocks: [newBlock('button')] }

describe('withBrandButton', () => {
  it("makes the brand's main colour the button colour, with readable text", () => {
    const out = withBrandButton(doc, brand(['#e11d48']))
    expect(out.style.buttonColor).toBe('#e11d48')
    expect(contrast(out.style.buttonTextColor, out.style.buttonColor)).toBeGreaterThanOrEqual(4.5)
    expect(out.style.textColor).toBe(DEFAULT_STYLE.textColor)
  })
  it('picks dark text on a pale brand colour', () => {
    const out = withBrandButton(doc, brand(['#fde68a']))
    expect(out.style.buttonTextColor).not.toBe('#ffffff')
  })
  it('changes nothing without a brand or without a colour, and keeps a button\'s own colour', () => {
    expect(withBrandButton(doc, null)).toBe(doc)
    expect(withBrandButton(doc, brand([]))).toBe(doc)
    const own = { style: DEFAULT_STYLE, blocks: [{ ...newBlock('button'), color: '#000000' } as never] }
    expect(withBrandButton(own, brand(['#e11d48'])).blocks).toBe(own.blocks)
  })
})
