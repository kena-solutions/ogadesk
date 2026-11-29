import { describe, expect, it } from 'vitest'

import { linkify } from './linkify'

describe('linkify', () => {
  it('makes a bare link clickable', () => {
    expect(linkify('https://paystack.com/pay/e3hlekos0j')).toEqual([{ type: 'link', text: 'https://paystack.com/pay/e3hlekos0j', href: 'https://paystack.com/pay/e3hlekos0j' }])
  })
  it('keeps surrounding text and leaves trailing punctuation outside the link', () => {
    expect(linkify('Pay here: https://a.com/x, thanks.')).toEqual([
      { type: 'text', text: 'Pay here: ' },
      { type: 'link', text: 'https://a.com/x', href: 'https://a.com/x' },
      { type: 'text', text: ', thanks.' },
    ])
  })
  it('handles several links and plain text', () => {
    const p = linkify('a http://x.com b https://y.org/z?q=1 c')
    expect(p.filter((x) => x.type === 'link')).toHaveLength(2)
    expect(linkify('no links here')).toEqual([{ type: 'text', text: 'no links here' }])
  })
  it('never links non-http schemes', () => {
    expect(linkify('javascript:alert(1) and data:text/html,hi')).toEqual([{ type: 'text', text: 'javascript:alert(1) and data:text/html,hi' }])
  })
  it('keeps a link inside parentheses balanced', () => {
    const p = linkify('(see https://a.com/x)')
    expect(p[1]).toMatchObject({ type: 'link', text: 'https://a.com/x' })
    expect(p[2]).toEqual({ type: 'text', text: ')' })
  })
})
