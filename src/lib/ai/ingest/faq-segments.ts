// The text side of the FAQ import. No server imports: the browser uses it too.

import type { QaPair } from './qa'

export const FAQ_SEGMENT_CHARS = 10_000

/** Parts of at most `max` characters, cut at paragraph, line or sentence ends where possible. */
export function faqSegments(text: string, max: number = FAQ_SEGMENT_CHARS): string[] {
  const out: string[] = []
  let rest = text.replace(/\r\n/g, '\n').trim()
  while (rest.length > max) {
    const head = rest.slice(0, max)
    // Only cut early when that still leaves a reasonably full part.
    const cut = ['\n\n', '\n', '. ', ' '].map((sep) => head.lastIndexOf(sep)).find((i) => i > max / 2)
    const at = cut === undefined ? max : cut + 1
    out.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest) out.push(rest)
  return out
}

/** Add imported pairs to the edited list: empty rows dropped, repeated questions skipped, capped. */
export function mergePairs(current: QaPair[], added: QaPair[], max: number): QaPair[] {
  const out = current.filter((p) => p.question.trim() || p.answer.trim())
  const seen = new Set(out.map((p) => p.question.trim().toLowerCase()))
  for (const p of added) {
    const key = p.question.trim().toLowerCase()
    if (out.length >= max) break
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
  }
  return out.length ? out : current
}
