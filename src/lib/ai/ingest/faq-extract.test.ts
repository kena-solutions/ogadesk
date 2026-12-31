import { describe, expect, it, vi } from 'vitest'

vi.mock('../config', () => ({ loadAiConfig: vi.fn() }))
vi.mock('../run', () => ({ runGeneration: vi.fn() }))

import { loadAiConfig } from '../config'
import { runGeneration } from '../run'
import { extractFaqs, readFaqAnswer } from './faq-extract'
import { faqSegments, mergePairs } from './faq-segments'

const db = {} as never
const answer = '[{"question":"Do you deliver?","answer":"Yes."}]'

describe('faqSegments', () => {
  it('cuts at paragraph ends and keeps all the text', () => {
    const parts = faqSegments(`${'a'.repeat(60)}\n\n${'b'.repeat(60)}`, 100)
    expect(parts).toEqual(['a'.repeat(60), 'b'.repeat(60)])
  })

  it('cuts unbroken text at the limit', () => {
    expect(faqSegments('a'.repeat(250), 100).map((p) => p.length)).toEqual([100, 100, 50])
  })
})

describe('readFaqAnswer', () => {
  it('reads a fenced array', () => {
    expect(readFaqAnswer('```json\n' + answer + '\n```')).toEqual([{ question: 'Do you deliver?', answer: 'Yes.' }])
  })

  it('keeps the complete pairs of an answer that was cut off', () => {
    const cut = '[{"question":"A {b}?","answer":"C."},{"question":"D?","answ'
    expect(readFaqAnswer(cut)).toEqual([{ question: 'A {b}?', answer: 'C.' }])
  })

  it('returns nothing for text that is not a list', () => {
    expect(readFaqAnswer('I cannot help with that.')).toEqual([])
  })
})

describe('mergePairs', () => {
  it('drops empty rows and repeated questions, up to the cap', () => {
    const added = [{ question: 'a?', answer: '1' }, { question: 'A?', answer: '2' }, { question: 'b?', answer: '3' }, { question: 'c?', answer: '4' }]
    expect(mergePairs([{ question: '', answer: '' }], added, 2)).toEqual([added[0], added[2]])
  })
})

describe('extractFaqs', () => {
  it("uses the platform first and the business's own key when it fails", async () => {
    vi.mocked(runGeneration).mockRejectedValueOnce(new Error('no credits')).mockResolvedValueOnce({ text: answer } as never)
    vi.mocked(loadAiConfig).mockResolvedValue({ source: 'own' } as never)
    expect(await extractFaqs(db, 'acct', 'text')).toHaveLength(1)
    expect(vi.mocked(runGeneration).mock.calls.map((c) => c[1].config.source)).toEqual(['platform', 'own'])
  })

  it('reports the platform error when there is no own key', async () => {
    vi.mocked(runGeneration).mockRejectedValueOnce(new Error('no credits'))
    vi.mocked(loadAiConfig).mockResolvedValue(null)
    await expect(extractFaqs(db, 'acct', 'text')).rejects.toThrow('no credits')
  })
})
