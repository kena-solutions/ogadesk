import { renderToString } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'

import en from '../../../messages/en.json'
import { DEFAULT_STYLE, newBlock } from '@/lib/templates/blocks'

import { BlockEmailEditor } from './block-email-editor'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const button = { ...newBlock('button'), href: 'https://shop.test' } as ReturnType<typeof newBlock>
const render = (blocks = [newBlock('title'), newBlock('text'), button]) =>
  renderToString(
    <NextIntlClientProvider locale="en" messages={en}>
      <BlockEmailEditor doc={{ style: DEFAULT_STYLE, blocks }} onChange={() => undefined} />
    </NextIntlClientProvider>,
  )

describe('BlockEmailEditor', () => {
  it('draws the palette and every block as it will be sent', () => {
    const html = render()
    expect(html).toContain('Heading')
    expect(html).toContain('Your headline')
    expect(html).toContain('Write your message here.')
    expect(html).toContain('Click here')
  })
  it('shows a hint when there are no blocks', () => {
    expect(render([])).toContain('Add a block from the left to start.')
  })
  it('has the block toolbar and a full add row in each column ready for the mouse, without selecting first', () => {
    const cols = newBlock('columns') as Extract<ReturnType<typeof newBlock>, { type: 'columns' }>
    const html = render([{ ...cols, cells: [[newBlock('text')], []] }])
    expect(html).toContain('group-hover/block:flex')
    expect(html).toContain('group-hover/cell:flex')
    // the empty cell offers every block type, not three
    expect(html).toContain('aria-label="Social links"')
    expect(html).toContain('aria-label="Spacer"')
  })
})
