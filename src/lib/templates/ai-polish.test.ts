import { describe, expect, it } from 'vitest'

import { contrast, polishDoc } from './ai-polish'
import { DEFAULT_STYLE, newBlock, type Block, type BlocksDoc } from './blocks'

const doc = (blocks: Block[], style = {}): BlocksDoc => ({ style: { ...DEFAULT_STYLE, ...style }, blocks })

describe('polishDoc', () => {
  it('measures contrast', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0)
    expect(contrast('#777777', '#ffffff')).toBeLessThan(4.6)
  })

  it('repairs invalid and unreadable page colours', () => {
    const out = polishDoc(doc([], { textColor: 'red', linkColor: '#fafafa', buttonColor: '#ffeb3b', buttonTextColor: '#ffffff' }))
    expect(out.style.textColor).toBe('#222222')
    expect(contrast(out.style.linkColor, out.style.contentBackground)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(out.style.buttonTextColor, out.style.buttonColor)).toBeGreaterThanOrEqual(4.5)
  })

  it('resets a dark card with dark text', () => {
    const out = polishDoc(doc([], { contentBackground: '#111111', textColor: '#222222' }))
    expect(out.style.contentBackground).toBe('#ffffff')
  })

  it('clears block colours that repeat or break the page style and keeps one alignment', () => {
    const t = { ...newBlock('text'), type: 'text' as const, text: 'Hello  \n\n', color: '#222222', align: 'left' as const, size: 30 }
    const h = { ...newBlock('title'), type: 'title' as const, text: 'Hi', color: '#fefefe', align: 'center' as const, level: 1 as const }
    const t2 = { ...t, id: 'x2', color: '' }
    const out = polishDoc(doc([h, t, t2] as Block[]))
    const [oh, ot] = out.blocks as Extract<Block, { type: 'title' | 'text' }>[]
    expect(oh.color).toBe('')
    expect(ot.color).toBe('')
    expect(oh.align).toBe(ot.align)
    expect(ot.type === 'text' && ot.size).toBe(18)
    expect(ot.type === 'text' && ot.text).toBe('Hello')
  })

  it('clamps spacers and fixes button text', () => {
    const sp = { ...newBlock('spacer'), type: 'spacer' as const, height: 90 }
    const bt = { ...newBlock('button'), type: 'button' as const, label: 'Go', href: 'https://x.y', color: '#ffeb3b', textColor: '#ffffff' }
    const out = polishDoc(doc([sp, bt] as Block[]))
    expect((out.blocks[0] as typeof sp).height).toBe(32)
    const b = out.blocks[1] as typeof bt
    expect(contrast(b.textColor || out.style.buttonTextColor, b.color || out.style.buttonColor)).toBeGreaterThanOrEqual(4.5)
  })
})
