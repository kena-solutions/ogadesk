import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { EMBED_SCRIPT } from './embed-script'

describe('embed.js as a static file', () => {
  it('is written from the script, byte for byte', () => {
    execFileSync('node', ['scripts/build-embed.mjs'])
    expect(readFileSync('public/embed.js', 'utf8')).toBe(EMBED_SCRIPT)
  })

  it('loads lazily unless the page asks for eager', () => {
    expect(EMBED_SCRIPT).toContain("getAttribute('data-loading') === 'eager' ? 'eager' : 'lazy'")
  })
})
