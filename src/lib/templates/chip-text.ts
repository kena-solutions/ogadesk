// Plain text with {{tags}} as the editor's document and back, for the SMS and WhatsApp text boxes. The text that is
// saved and sent never changes: chips are only how it is shown and edited. Pure (safe in the browser).

import { ANY_TAG } from './variable-tags'

export type ChipNode = { type: 'text'; text: string } | { type: 'hardBreak' } | { type: 'variable'; attrs: { tag: string } }
export interface ChipDoc { type: 'doc'; content: { type: 'paragraph'; content?: ChipNode[] }[] }

const clean = (inner: string) => inner.replace(/&quot;/g, '"').replace(/&nbsp;|\u00a0/g, ' ').trim()

/** The text as a document: each {{tag}} is a chip node, each line break a hard break, all in one paragraph. */
export function textToDoc(text: string): ChipDoc {
  const content: ChipNode[] = []
  text.split('\n').forEach((line, i) => {
    if (i > 0) content.push({ type: 'hardBreak' })
    let last = 0
    for (const m of line.matchAll(ANY_TAG)) {
      if (m.index > last) content.push({ type: 'text', text: line.slice(last, m.index) })
      content.push({ type: 'variable', attrs: { tag: clean(m[1]!) } })
      last = m.index + m[0].length
    }
    if (last < line.length) content.push({ type: 'text', text: line.slice(last) })
  })
  return { type: 'doc', content: [{ type: 'paragraph', ...(content.length ? { content } : {}) }] }
}

interface Json { type?: string; text?: string; attrs?: { tag?: string }; content?: Json[] }

/** The document written back as plain text: chips become their {{tag}}, hard breaks and paragraphs a new line. */
export function docToText(doc: unknown): string {
  const lines: string[] = []
  const walk = (node: Json, line: { v: string }) => {
    if (node.type === 'text') line.v += node.text ?? ''
    else if (node.type === 'hardBreak') {
      lines.push(line.v)
      line.v = ''
    } else if (node.type === 'variable') line.v += `{{${node.attrs?.tag ?? ''}}}`
    else for (const c of node.content ?? []) walk(c, line)
  }
  for (const p of (doc as Json).content ?? []) {
    const line = { v: '' }
    walk(p, line)
    lines.push(line.v)
  }
  return lines.join('\n')
}
