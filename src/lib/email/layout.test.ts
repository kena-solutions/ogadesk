import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { authTemplates } from './auth-templates'
import { themed } from './layout'

describe('one email design', () => {
  it('rebuilds bare or missing HTML from the text, and leaves ours alone', () => {
    const html = themed('Hello', 'First line\nsecond\n\nSee https://ogadesk.com/x.', '<p>bare</p>')
    expect(html).toContain('data-ogadesk-email')
    expect(html).toContain('First line<br>second')
    expect(html).toContain('href="https://ogadesk.com/x"')
    expect(html).not.toContain('<p>bare</p>')
    expect(themed('Other', 'text', html)).toBe(html)
  })

  // Supabase sends the sign-in emails from its own copies: these files are what gets pasted there.
  // After changing the layout: UPDATE_EMAIL_TEMPLATES=1 npx vitest run src/lib/email/layout.test.ts
  it('keeps the auth email templates in the same design', () => {
    const dir = join(__dirname, '../../../supabase/templates')
    const all = authTemplates()
    if (process.env.UPDATE_EMAIL_TEMPLATES) for (const [file, t] of Object.entries(all)) writeFileSync(join(dir, file), t.html)
    expect(readdirSync(dir).sort()).toEqual(Object.keys(all).sort())
    for (const [file, t] of Object.entries(all)) expect(readFileSync(join(dir, file), 'utf8')).toBe(t.html)
  })
})
