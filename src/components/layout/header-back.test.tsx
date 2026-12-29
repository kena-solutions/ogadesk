import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { BackArrow, HeaderBack } from './header-back'

describe('the top bar back arrow', () => {
  it('is a link when it has somewhere to go, a button when it has something to do', () => {
    const link = renderToStaticMarkup(<BackArrow href="/broadcasts" label="All broadcasts" />)
    expect(link).toContain('href="/broadcasts"')
    expect(link).toContain('aria-label="All broadcasts"')
    const button = renderToStaticMarkup(<BackArrow onClick={() => {}} label="Back" />)
    expect(button).toContain('<button type="button"')
    expect(button).toContain('aria-label="Back"')
  })

  it('draws nothing in the page itself', () => {
    expect(renderToStaticMarkup(<HeaderBack href="/forms" label="Back" />)).toBe('')
  })
})
