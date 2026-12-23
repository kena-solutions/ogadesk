import { describe, expect, it } from 'vitest'

import { htmlToText, sanitizeEmailHtml, textToHtml } from './html'

describe('sanitizeEmailHtml', () => {
  it('removes scripts, frames, forms and their content', () => {
    const { html } = sanitizeEmailHtml('<p>Hi</p><script>alert(1)</script><iframe src="https://x.test"></iframe><form><input name="a">secret</form><style>p{color:red}</style>')
    expect(html).toBe('<p>Hi</p>')
  })
  it('removes event handlers, classes and ids', () => {
    const { html } = sanitizeEmailHtml('<p onclick="x()" class="a" id="b" style="color:red">Hi</p>')
    expect(html).toBe('<p style="color:red">Hi</p>')
  })
  it('drops javascript links and keeps safe ones, collecting the list', () => {
    const { html, links } = sanitizeEmailHtml('<a href="javascript:alert(1)">a</a><a href=" JaVa\nscript:x">b</a><a href="https://ok.test/p?a=1&b=2">c</a><a href="mailto:a@b.co">d</a>')
    expect(html).not.toMatch(/javascript/i)
    expect(html).toContain('href="https://ok.test/p?a=1&amp;b=2"')
    expect(html).toContain('href="mailto:a@b.co"')
    expect(links).toEqual(['https://ok.test/p?a=1&b=2'])
  })
  it('keeps only https images', () => {
    const { html } = sanitizeEmailHtml('<img src="https://i.test/a.png" alt="A" onerror="x()"><img src="http://i.test/a.png"><img src="data:image/png;base64,AAA"><img src="javascript:x">')
    expect(html).toBe('<img src="https://i.test/a.png" alt="A">')
  })
  it('filters styles', () => {
    const { html } = sanitizeEmailHtml('<p style="color:red;background:url(https://x.test/a.png);position:fixed;margin:0 auto;behavior:url(x)">Hi</p>')
    expect(html).toBe('<p style="color:red;margin:0 auto">Hi</p>')
  })
  it('keeps tables and closes what was left open', () => {
    const { html } = sanitizeEmailHtml('<table width="600"><tr><td colspan="2"><b>Hi')
    expect(html).toBe('<table width="600"><tr><td colspan="2"><b>Hi</b></td></tr></table>')
  })
  it('drops unknown tags but keeps their text, and escapes text', () => {
    const { html } = sanitizeEmailHtml('<blink>a</blink> 1 < 2 &amp; <foo>b</foo>')
    expect(html).toBe('a 1 &lt; 2 &amp; b')
  })
  it('leaves our variables alone', () => {
    expect(sanitizeEmailHtml('<p>Hi {{first_name | default: "there"}}</p>').html).toBe('<p>Hi {{first_name | default: "there"}}</p>')
  })
})

describe('htmlToText', () => {
  it('writes paragraphs, lists and links as text', () => {
    const t = htmlToText('<h1>Hello</h1><p>See <a href="https://a.test/x">our site</a></p><ul><li>One</li><li>Two</li></ul><script>x</script>')
    expect(t).toBe('Hello\n\nSee our site (https://a.test/x)\n\n- One\n- Two')
  })
})

describe('textToHtml', () => {
  it('escapes and wraps paragraphs', () => {
    expect(textToHtml('a <b>\nc\n\nd')).toBe('<p>a &lt;b&gt;<br>c</p><p>d</p>')
  })
})
