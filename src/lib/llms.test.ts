import { describe, expect, it } from 'vitest'

import { getHelp } from '@/lib/help'

import { htmlToMarkdown, llmsFull, llmsIndex } from './llms'

const BASE = 'https://example.test'

describe('llms.txt', () => {
  it('has a title, a summary and a link to every help article and to the API', () => {
    const text = llmsIndex(BASE)
    expect(text.startsWith('# ')).toBe(true)
    expect(text).toContain('\n> ')
    expect(text).toContain(`${BASE}/docs`)
    expect(text).toContain(`${BASE}/llms-full.txt`)
    for (const c of getHelp('en')) for (const a of c.articles) expect(text).toContain(`${BASE}/help/${c.id}/${a.slug}`)
  })

  it('carries the guides, the endpoints and the articles in full', () => {
    const text = llmsFull(BASE)
    expect(text).toContain('## Bulk messaging')
    expect(text).toContain('### POST /messages/bulk')
    expect(text).toContain('# Connect with MCP')
    for (const c of getHelp('en')) for (const a of c.articles) expect(text).toContain(`## ${a.title}`)
    expect(text).not.toContain('{{BASE_URL}}')
    expect(text).not.toMatch(/<\/?(p|li|ul|ol|h2|strong)\b[^>]*>/)
  })

  it('turns help HTML into Markdown', () => {
    expect(htmlToMarkdown('<h2 id="x">Steps</h2>\n<ol><li>Open <strong>Settings</strong> &amp; go.</li></ol>\n<p><a href="/docs">Docs</a></p>'))
      .toBe('## Steps\n\n- Open **Settings** & go.\n\n[Docs](/docs)')
  })
})
