import { describe, expect, it } from 'vitest'

import { detectBrand, stylesheetLinks } from './detect'

const PAGE = 'https://acme.example/'
const html = `<!doctype html><html><head><title>Acme Bakery | Fresh bread daily</title>
<meta name="theme-color" content="#d9480f"><meta property="og:image" content="/og.jpg">
<link rel="icon" sizes="192x192" href="/icon-192.png"><link rel="apple-touch-icon" href="/touch.png">
<link rel="stylesheet" href="/site.css"><link rel="stylesheet" href="http://acme.example/b.css"><link rel="stylesheet" href="/c.css">
<style>:root{--brand-primary:#1d4ed8} h1,h2{font-family:"Playfair Display",Georgia,serif;color:#111} body{font-family:Inter,sans-serif;color:#222}
.btn{background:#d9480f}.x{color:#d9480f}.y{color:#808080}</style></head>
<body><header class="site-header"><a href="/"><img class="brand-logo" src="/img/logo.png" alt="Acme"></a></header>
<img src="/hero.jpg" alt="bread"><footer>
<a href="https://www.instagram.com/acmebakery/">ig</a><a href="https://facebook.com/">home only</a>
<a href="https://twitter.com/intent/tweet?text=x">share</a><a href="https://x.com/acme">x</a>
<a href="https://wa.me/2348000000000">wa</a><a href="https://www.instagram.com/other/">dup</a></footer></body></html>`

describe('detectBrand', () => {
  const d = detectBrand(html, PAGE, ['a{color:#d9480f}'])
  it('reads the business name', () => expect(d.name).toBe('Acme Bakery'))
  it('puts a logo image first, then icons, then the share picture; all https', () => {
    expect(d.logos[0]).toBe('https://acme.example/img/logo.png')
    expect(d.logos).toContain('https://acme.example/touch.png')
    expect(d.logos.at(-1)).toBe('https://acme.example/og.jpg')
    expect(d.logos.every((l) => l.startsWith('https://'))).toBe(true)
  })
  it('finds brand colours first, then a dark neutral and white', () => {
    expect(d.colors[0]).toBe('#d9480f')
    expect(d.colors).toContain('#1d4ed8')
    expect(d.colors).not.toContain('#808080')
    expect(d.colors.slice(-2)).toEqual(['#111111', '#ffffff'])
  })
  it('maps fonts to the email-safe families', () => {
    expect(d.headingFont).toBe('serif')
    expect(d.bodyFont).toBe('sans')
    expect(d.fontNames.heading).toBe('Playfair Display')
  })
  it('finds social pages once each and skips home pages and share links', () => {
    expect(d.social).toEqual([
      { network: 'instagram', url: 'https://www.instagram.com/acmebakery/' },
      { network: 'x', url: 'https://x.com/acme' },
      { network: 'whatsapp', url: 'https://wa.me/2348000000000' },
    ])
  })
  it('lists at most two linked stylesheets, upgraded to https', () => {
    expect(stylesheetLinks(html, PAGE)).toEqual(['https://acme.example/site.css', 'https://acme.example/b.css'])
  })
  it('copes with an empty or hostile page', () => {
    const e = detectBrand('', PAGE)
    expect(e.logos).toEqual([])
    expect(e.colors).toEqual(['#111111', '#ffffff'])
    const h = detectBrand('<img src="javascript:alert(1)" class="logo"><a href="javascript:x">y</a><link rel="icon" href="data:image/png;base64,AAA">', PAGE)
    expect(h.logos).toEqual([])
    expect(h.social).toEqual([])
  })
})
