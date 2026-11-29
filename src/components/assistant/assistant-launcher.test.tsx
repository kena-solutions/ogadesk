import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AssistantLauncher } from './assistant-launcher'

describe('AssistantLauncher (not dragged yet)', () => {
  const html = renderToStaticMarkup(<AssistantLauncher label="Open oga" hint="Ctrl/⌘ J · drag to move" onOpen={() => {}} />)

  it('stays in the bottom-right corner exactly as before until it is moved', () => {
    expect(html).toContain('bottom-5')
    expect(html).toContain('right-5')
    expect(html).toContain('max-lg:bottom-20')
    expect(html).not.toContain('style=') // no pixel position yet
  })

  it('tells people they can move it, and is usable by touch and keyboard', () => {
    expect(html).toContain('title="Open oga · Ctrl/⌘ J · drag to move"')
    expect(html).toContain('aria-label="Open oga"')
    expect(html).toContain('touch-none') // the page must not scroll while a finger drags it
    expect(html).toContain('cursor-grab')
    expect(html).toContain('<button')
  })
})
