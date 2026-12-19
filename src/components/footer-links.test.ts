import { describe, expect, it } from 'vitest'
import { footerColumns } from './footer-links'

describe('footer links', () => {
  it('has unique keys and only site-internal paths apart from the status page', () => {
    const cols = footerColumns((p) => (p === '/' ? '/fr' : `/fr${p}`))
    const links = cols.flatMap((c) => c.links)
    expect(new Set(links.map((l) => l.key)).size).toBe(links.length)
    // The status page is hosted off-site on purpose, so it stays up when the site doesn't.
    for (const l of links) if (l.key !== 'status') expect(l.href.startsWith('/')).toBe(true)
    expect(links.find((l) => l.key === 'status')?.href).toBe('https://stats.uptimerobot.com/srN8TLp9NE')
    expect(links.find((l) => l.key === 'blog')?.href).toBe('/fr/blog')
    expect(links.find((l) => l.key === 'pricing')?.href).toBe('/fr#pricing')
  })
})
