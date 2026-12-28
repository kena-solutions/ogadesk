import { describe, expect, it } from 'vitest'

import { BLOCK_TYPES, blockRows, defaultPad, blocksToCleanHtml, blocksToHtml, DEFAULT_STYLE, newBlock, normalizeDoc, type Block, type BlocksDoc } from './blocks'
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
    for (const needle of ['Your headline', 'Write your message here.', 'https://i.test/a.png', 'Click here', '/email-icons/x.png', 'alt="X"', 'Shop', 'Your HTML', 'max-width:600px', 'bgcolor="#f3f4f6"', 'border-top:1px solid #e5e7eb', 'height:24px', 'border-radius:6px']) expect(clean).toContain(needle)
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

describe('padding and device choice on any block', () => {
  const text = (extra: Record<string, unknown>) => Object.assign(newBlock('text'), extra)

  it('keeps pad and show through normalizeDoc, clamped, and drops anything else', () => {
    const d = normalizeDoc({ blocks: [{ type: 'text', text: 'a', pad: { top: 500, right: -3, bottom: 'x', left: 12 }, show: 'mobile' }, { type: 'divider', show: 'tablet', pad: 'big' }] })!
    expect(d.blocks[0]).toMatchObject({ pad: { top: 80, right: 0, bottom: 0, left: 12 }, show: 'mobile' })
    expect(d.blocks[1]!.show).toBeUndefined()
    expect(d.blocks[1]!.pad).toBeUndefined()
  })

  it('writes the block\'s own padding instead of the default one', () => {
    const html = blocksToHtml(doc([text({ pad: { top: 1, right: 2, bottom: 3, left: 4 } })]))
    expect(html).toContain('padding:1px 2px 3px 4px')
    expect(blocksToHtml(doc([text({})]))).toContain('padding:8px 24px')
    expect(defaultPad('button')).toEqual({ top: 12, right: 24, bottom: 12, left: 24 })
  })

  it('tags the row for the chosen device, and the sanitiser keeps that class and no other', () => {
    const html = blocksToCleanHtml(doc([text({ show: 'mobile' })]))
    expect(html).toContain('<tr class="ogd-mobile">')
    expect(sanitizeEmailHtml('<p class="evil ogd-desktop other" id="x">hi</p>').html).toBe('<p class="ogd-desktop">hi</p>')
    expect(sanitizeEmailHtml('<p class="evil">hi</p>').html).toBe('<p>hi</p>')
  })
})

describe('social block', () => {
  it('writes a linked round icon from our own site for every address, and skips unsafe ones', () => {
    const b = newBlock('social')
    if (b.type === 'social') b.items = [{ network: 'facebook', url: 'https://facebook.com/a' }, { network: 'x', url: 'javascript:alert(1)' }, { network: 'youtube', url: '' }]
    const html = blocksToCleanHtml(doc([b]))
    expect(html).toContain('href="https://facebook.com/a"')
    expect(html).toMatch(/src="https?:\/\/[^"]+\/email-icons\/facebook\.png"/)
    expect(html).toContain('alt="Facebook"')
    expect(html).toContain('width="32"')
    expect(html).not.toContain('x.png')
    expect(html).not.toContain('youtube.png')
    // A new block has no address yet: the canvas shows its icon, a sent email does not.
    expect(blocksToCleanHtml(doc([newBlock('social')]))).not.toContain('facebook.png')
    expect(blockRows(newBlock('social'), DEFAULT_STYLE, { preview: true })).toContain('facebook.png')
  })
})

describe('editor polish', () => {
  it('shows a button without a link on the canvas, but a sent email leaves it out', () => {
    const b = { ...newBlock('button'), href: '' } as Block
    expect(blockRows(b, DEFAULT_STYLE, { preview: true })).toContain('Click here')
    expect(blockRows(b, DEFAULT_STYLE)).toBe('')
    expect(blockRows({ ...b, href: 'https://x.test' } as Block, DEFAULT_STYLE)).toContain('href="https://x.test"')
  })
  it('starts a social block with every network and no addresses', () => {
    const b = newBlock('social')
    expect(b.type === 'social' && b.items.map((i) => i.network)).toEqual(['facebook', 'instagram', 'x', 'linkedin', 'youtube', 'tiktok', 'whatsapp'])
    expect(blocksToCleanHtml(doc([b]))).not.toContain('.png')
  })
  it('writes formatted text and cleans it, keeping plain text beside it', () => {
    const d = normalizeDoc({ blocks: [{ id: 'a', type: 'text', text: 'old', html: '<p>Hi <strong onclick="x()">there</strong><script>bad()</script></p>' }] })!
    const t = d.blocks[0]!
    expect(t.type === 'text' && t.html).toBe('<p>Hi <strong>there</strong></p>')
    expect(t.type === 'text' && t.text).toBe('Hi there')
    const out = blocksToCleanHtml(d)
    expect(out).toContain('<strong>there</strong>')
    expect(out).not.toContain('script')
  })
  it('writes plain text blocks exactly as before', () => {
    const rows = blockRows({ ...newBlock('text'), text: 'a\nb' } as never, DEFAULT_STYLE)
    expect(rows).toContain('a<br>b')
  })
})

