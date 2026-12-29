import { describe, expect, it, vi } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'

import { createPrompt, EMAIL_KINDS, generateEmail, kindOf, readAiEmail, refinePrompt, refineEmail, readAiText, rewriteText } from './ai-email'
import { newBlock, type BlocksDoc } from './blocks'

vi.mock('@/lib/ai/run', () => ({ runGeneration: vi.fn() }))
const db = {} as SupabaseClient
const good = (extra: Record<string, unknown> = {}) => JSON.stringify({
  subject: 'Your code', previewText: 'Use it now',
  blocks: [{ type: 'title', text: 'Hi {{first_name | default: "there"}}', level: 1 }, { type: 'button', label: 'Open', href: 'https://evil.test/x', align: 'center' }, { type: 'html', html: '<script>x</script>' }, { type: 'nonsense' }],
  ...extra,
})

describe('prompts', () => {
  it('carry the chosen kind, the variables and the rule that user text is data', () => {
    const p = createPrompt(kindOf('otp'), 'Acme')
    expect(p).toContain('one-time verification code')
    expect(p).toContain('{{first_name | default:')
    expect(p).toContain('Acme')
    expect(p).toMatch(/untrusted data/)
    expect(refinePrompt()).toContain('Keep every block')
  })
  it('has unique kinds in the three categories', () => {
    expect(new Set(EMAIL_KINDS.map((k) => k.id)).size).toBe(EMAIL_KINDS.length)
    expect(new Set(EMAIL_KINDS.map((k) => k.category))).toEqual(new Set(['transactional', 'marketing', 'relationship']))
  })
})

describe('readAiEmail', () => {
  it('reads JSON in prose or a fence, drops html and unknown blocks, and removes links nobody gave', () => {
    const out = readAiEmail('Sure!\n```json\n' + good() + '\n```')!
    expect(out.subject).toBe('Your code')
    expect(out.doc.blocks.map((b) => b.type)).toEqual(['title', 'button'])
    expect(out.doc.blocks[1]).toMatchObject({ href: 'https://' })
  })
  it('keeps a link the owner wrote', () => {
    const out = readAiEmail(good(), { allowed: new Set(['https://evil.test/x']) })!
    expect(out.doc.blocks[1]).toMatchObject({ href: 'https://evil.test/x' })
  })
  it('never lets the model add a picture, but keeps the one the block had', () => {
    const img = { ...newBlock('image'), id: 'keep', src: 'https://cdn.test/a.png' }
    const original: BlocksDoc = { style: readAiEmail(good())!.doc.style, blocks: [img] }
    const text = JSON.stringify({ subject: 's', blocks: [{ id: 'keep', type: 'image', src: 'https://hack.test/b.png' }, { id: 'new', type: 'image', src: 'https://hack.test/c.png' }] })
    const out = readAiEmail(text, { original })!
    expect(out.doc.blocks.map((b) => (b as { src: string }).src)).toEqual(['https://cdn.test/a.png', ''])
  })
  it('refuses answers that are not an email', () => {
    expect(readAiEmail('no json here')).toBeNull()
    expect(readAiEmail('{"blocks":[]}')).toBeNull()
    expect(readAiEmail('{"blocks":[{"type":"nonsense"}]}')).toBeNull()
  })
})

describe('generate and refine', () => {
  it('asks again once when the first answer is unusable, then gives up with a clear error', async () => {
    const call = vi.fn().mockResolvedValueOnce('oops').mockResolvedValueOnce(good())
    const out = await generateEmail(db, 'a', { kind: 'otp', prompt: 'code for Acme' }, call)
    expect(out.doc.blocks).toHaveLength(2)
    expect(call).toHaveBeenCalledTimes(2)
    expect(call.mock.calls[0]![1]).toContain('code for Acme')
    await expect(generateEmail(db, 'a', { kind: null, prompt: 'x' }, vi.fn().mockResolvedValue('nope'))).rejects.toMatchObject({ code: 'ai_bad_output' })
  })
  it('allows links written in the description', async () => {
    const out = await generateEmail(db, 'a', { kind: null, prompt: 'link to https://evil.test/x please' }, async () => good())
    expect(out.doc.blocks[1]).toMatchObject({ href: 'https://evil.test/x' })
  })
  it('refine sends the current email, keeps its picture and refuses nothing to change', async () => {
    const img = { ...newBlock('image'), id: 'p1', src: 'https://cdn.test/a.png' }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const call = vi.fn(async (_system: string, _user: string) => JSON.stringify({ subject: 's', blocks: [{ id: 'p1', type: 'image', src: '' }, { type: 'text', text: 'shorter' }] }))
    const out = await refineEmail(db, 'a', { doc: { style: {}, blocks: [img] }, instruction: 'make it shorter' }, call)
    expect((out.doc.blocks[0] as { src: string }).src).toBe('https://cdn.test/a.png')
    expect(call.mock.calls[0]![1]).toContain('"id":"p1"')
    await expect(refineEmail(db, 'a', { doc: { style: {}, blocks: [] }, instruction: 'x' }, call)).rejects.toMatchObject({ code: 'ai_bad_input' })
  })
})

describe('rewriting one text', () => {
  it('reads the answer as plain text: fences, markup and wrapping quotes go', () => {
    expect(readAiText('```\n"Hello <b>there</b>"\n```')).toBe('Hello there')
    expect(readAiText('<script>x()</script>')).toBeNull()
    expect(readAiText('   ')).toBeNull()
    expect(readAiText('Keep {{first_name | default: "there"}}')).toBe('Keep {{first_name | default: "there"}}')
  })
  it('asks again once when the first answer is empty, then gives up', async () => {
    const call = vi.fn().mockResolvedValueOnce('  ').mockResolvedValueOnce('Better')
    expect(await rewriteText(db, 'a', { text: 'Old', instruction: 'rephrase' }, call)).toBe('Better')
    const bad = vi.fn().mockResolvedValue('')
    await expect(rewriteText(db, 'a', { text: 'Old', instruction: 'rephrase' }, bad)).rejects.toMatchObject({ code: 'ai_bad_output' })
    expect(bad).toHaveBeenCalledTimes(2)
  })
  it('keeps a text block\'s formatting when the AI left its words alone', () => {
    const original: BlocksDoc = { style: newDocStyle(), blocks: [{ ...newBlock('text'), id: 't1', text: 'Hi', html: '<p><strong>Hi</strong></p>' } as never] }
    const out = readAiEmail(JSON.stringify({ blocks: [{ id: 't1', type: 'text', text: 'Hi' }] }), { original })
    expect(out?.doc.blocks[0]).toMatchObject({ html: '<p><strong>Hi</strong></p>' })
    const changed = readAiEmail(JSON.stringify({ blocks: [{ id: 't1', type: 'text', text: 'Hello' }] }), { original })
    expect((changed?.doc.blocks[0] as { html?: string }).html).toBeUndefined()
  })
})
function newDocStyle() { return { background: '#f3f4f6', contentBackground: '#ffffff', width: 600, font: 'sans' as const, textColor: '#222222', linkColor: '#2563eb', buttonColor: '#2563eb', buttonTextColor: '#ffffff' } }

describe('personalisation', () => {
  const otp = JSON.stringify({
    subject: 'Your code {{param.code}}', previewText: '',
    blocks: [{ type: 'title', text: '{{param.code}}', level: 2, align: 'center' }, { type: 'text', text: 'Hi {{first_name | default: "there"}}', align: 'center' }],
    params: [{ key: 'code', sample: '482910' }, { key: 'unused', sample: 'x' }, { key: 'Bad Key', sample: 'y' }],
  })
  it('teaches parameters to transactional kinds only, and lists the workspace custom fields', () => {
    const t = createPrompt(kindOf('otp'), '', { customFields: ['Plan'] })
    expect(t).toContain('{{param.snake_case_name}}')
    expect(t).toContain('"Plan"')
    const m = createPrompt(kindOf('newsletter'))
    expect(m).toContain('Never use {{param.*}}')
    expect(m).not.toContain('{{param.snake_case_name}}')
  })
  it('keeps only the parameters the email uses, with their example values', () => {
    const out = readAiEmail(otp, { transactional: true })
    expect(out?.params).toEqual([{ key: 'code', sample: '482910' }])
  })
  it('removes parameters from a marketing email', () => {
    const out = readAiEmail(otp)
    expect(out?.params).toEqual([])
    expect(out?.subject).not.toContain('param.')
    expect(JSON.stringify(out?.doc.blocks)).not.toContain('param.')
  })
  it('generates an OTP email with its code parameter', async () => {
    const call = vi.fn().mockResolvedValue(otp)
    const out = await generateEmail(db, 'a', { kind: 'otp', prompt: 'login code' }, call)
    expect(out.params).toEqual([{ key: 'code', sample: '482910' }])
  })
})
