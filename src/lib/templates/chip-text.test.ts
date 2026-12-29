import { describe, expect, it } from 'vitest'

import { docToText, textToDoc } from './chip-text'

const round = (s: string) => docToText(textToDoc(s))

describe('chip text', () => {
  it('plain text, emoji and blank lines come back exactly', () => {
    for (const s of ['', 'Hello', 'a\nb', 'a\n\nb\n', '🙂 hi\n\n\nbye', '  spaced  out  ']) expect(round(s)).toBe(s)
  })
  it('tags become chips and come back as the same text', () => {
    for (const s of ['Hi {{first_name}}', '{{param.otp | default: "111111"}} is your code', 'x {{custom: "Course" | default: "ours"}} y\n{{date: today}}', 'Dear {{1}}, order {{2}}']) expect(round(s)).toBe(s)
    const doc = textToDoc('this is your opt{{param.otp | default: "111111"}}')
    expect(doc.content[0]!.content).toEqual([{ type: 'text', text: 'this is your opt' }, { type: 'variable', attrs: { tag: 'param.otp | default: "111111"' } }])
  })
  it('spaces inside the braces are tidied, the rest is untouched', () => {
    expect(round('Hi {{ first_name }}!')).toBe('Hi {{first_name}}!')
  })
  it('lines are one paragraph with hard breaks', () => {
    const doc = textToDoc('a\nb')
    expect(doc.content).toHaveLength(1)
    expect(doc.content[0]!.content!.map((n) => n.type)).toEqual(['text', 'hardBreak', 'text'])
  })
  it('an empty text is one empty paragraph', () => {
    expect(textToDoc('').content).toEqual([{ type: 'paragraph' }])
  })
  it('reads more than one paragraph too (pasted content)', () => {
    expect(docToText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'b' }] }] })).toBe('a\nb')
  })
})
