import { describe, expect, it } from 'vitest'

import { BLOCK_TYPES, blocksToCleanHtml, blocksToHtml, DEFAULT_STYLE, newBlock, normalizeDoc, type BlocksDoc } from './blocks'
import { sanitizeEmailHtml } from './html'

const doc = (blocks: BlocksDoc['blocks']): BlocksDoc => ({ style: DEFAULT_STYLE, blocks })

describe('blocksToHtml', () => {
  it('writes every block type without losing anything the sanitiser would remove', () => {
    const blocks = BLOCK_TYPES.map((t) => {
      const b = newBlock(t)
      if (b.type === 'image' || b.type === 'logo') b.src = 'https://i.test/a.png'
      if (b.type === 'button') b.href = 'https://a.test'
      if (b.type === 'social') b.items = [{ network: 'x', url: 'https://x.com/a' }]
      if (b.type === 'navigation') b.items = [{ label: 'Shop', url: 'https://a.test/shop' }]
      return b
    })
    const raw = blocksToHtml(doc(blocks))
    // The sanitiser keeps what our own output needs: layout attributes and the allowed styles.
    const clean = sanitizeEmailHtml(raw).html
    for (const needle of ['Your headline', 'Write your message here.', 'https://i.test/a.png', 'Click here', '>X</a>', 'Shop', 'Your HTML', 'max-width:600px', 'bgcolor="#f3f4f6"', 'border-top:1px solid #e5e7eb', 'height:24px', 'border-radius:6px']) expect(clean).toContain(needle)
  })
  it('writes a video as a linked picture with a text line, and a product with its button', () => {
    const v = newBlock('video')
    const p = newBlock('product')
    if (v.type === 'video') Object.assign(v, { src: 'https://i.test/v.png', href: 'https://v.test/watch', caption: 'Watch <now>' })
    if (p.type === 'product') Object.assign(p, { src: 'https://i.test/p.png', name: 'Mug', price: 'KES 500', href: 'https://a.test/mug' })
    const html = blocksToCleanHtml(doc([v, p]))
    expect(html).toContain('href="https://v.test/watch"')
    expect(html).toContain('Watch &lt;now&gt;')
    expect(html).toContain('Mug')
    expect(html).toContain('KES 500')
    expect(html).toContain('href="https://a.test/mug"')
    // A bare "https://" (a new block's placeholder) is not a link.
    expect(blocksToCleanHtml(doc([newBlock('video')]))).not.toContain('Watch the video')
  })
  it('escapes text and keeps variables', () => {
    const t = newBlock('text')
    if (t.type === 'text') t.text = 'Hi {{first_name | default: "there"}} <script>x</script> & more\nline two'
    const html = blocksToCleanHtml(doc([t]))
    expect(html).toContain('{{first_name | default: "there"}}')
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt; &amp; more<br>line two')
    expect(html).not.toContain('<script')
  })
  it('leaves out unsafe links and images', () => {
    const img = newBlock('image')
    if (img.type === 'image') img.src = 'javascript:alert(1)'
    const btn = newBlock('button')
    if (btn.type === 'button') btn.href = 'javascript:alert(1)'
    const nav = newBlock('navigation')
    if (nav.type === 'navigation') nav.items = [{ label: 'x', url: 'data:text/html,hi' }]
    const html = blocksToCleanHtml(doc([img, btn, nav]))
    expect(html).not.toMatch(/javascript|data:|<img|<a /)
  })
  it('is table based, fixed to the chosen width and never wider than the screen', () => {
    const html = blocksToHtml({ style: { ...DEFAULT_STYLE, width: 520 }, blocks: [] })
    expect(html).toContain('max-width:520px')
    expect(html).toContain('width:100%')
    expect(html).toContain('<table')
  })
  it('sanitises a raw html block', () => {
    const h = newBlock('html')
    if (h.type === 'html') h.html = '<p onclick="x()">ok</p><iframe src="https://x.test"></iframe>'
    const html = blocksToCleanHtml(doc([h]))
    expect(html).toContain('<p>ok</p>')
    expect(html).not.toContain('iframe')
  })
})

describe('normalizeDoc', () => {
  it('rejects things that are not a document', () => {
    expect(normalizeDoc(null)).toBeNull()
    expect(normalizeDoc({})).toBeNull()
    expect(normalizeDoc({ blocks: 'x' })).toBeNull()
  })
  it('repairs the style and drops unknown or broken blocks', () => {
    const d = normalizeDoc({
      style: { background: 'red', width: 5000, font: 'comic' },
      blocks: [{ type: 'text', text: 'a', align: 'weird', size: 99 }, { type: 'script' }, null, { type: 'spacer', height: -4 }, { type: 'social', items: [{ network: 'evil', url: 'x' }] }],
    })!
    expect(d.style).toMatchObject({ background: DEFAULT_STYLE.background, width: 700, font: 'sans' })
    expect(d.blocks.map((b) => b.type)).toEqual(['text', 'spacer', 'social'])
    expect(d.blocks[0]).toMatchObject({ align: 'left', size: 24 })
    expect(d.blocks[1]).toMatchObject({ height: 4 })
    expect(d.blocks[2]).toMatchObject({ items: [] })
  })
  it('keeps at most 100 blocks', () => {
    const d = normalizeDoc({ blocks: Array.from({ length: 150 }, () => ({ type: 'divider' })) })!
    expect(d.blocks).toHaveLength(100)
  })
})
