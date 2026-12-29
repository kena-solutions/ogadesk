import { describe, expect, it, vi } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'

import { createPrompt, EMAIL_KINDS, generateEmail, kindOf, readAiEmail, refinePrompt, refineEmail, readAiText, rewriteText } from './ai-email'
import { EMPTY_BRAND } from '@/lib/brand/types'

import { allBlocks } from './block-tree'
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

describe('the writer decides the category when asked to', () => {
  const body = (extra: object) => JSON.stringify({ name: 'Login code', subject: 'Code', previewText: '', blocks: [{ type: 'text', text: 'Hi', align: 'left', size: 16 }], ...extra })
  it('keeps the chosen kind\'s category and still names the email', () => {
    const out = readAiEmail(body({ category: 'marketing' }), { transactional: true })!
    expect(out.category).toBe('transactional')
    expect(out.name).toBe('Login code')
  })
  it('takes the category the model gives when it was left to it', () => {
    expect(readAiEmail(body({ category: 'transactional' }), { auto: true, transactional: false })!.category).toBe('transactional')
    expect(readAiEmail(body({ category: 'marketing' }), { auto: true, transactional: true })!.category).toBe('marketing')
  })
  it('keeps the current category when the model says nothing, and makes parameters transactional', () => {
    expect(readAiEmail(body({}), { auto: true, transactional: true })!.category).toBe('transactional')
    expect(readAiEmail(body({}), { auto: true, transactional: false })!.category).toBe('marketing')
    const out = readAiEmail(body({ category: 'marketing', subject: 'Code {{param.code}}', params: [{ key: 'code', sample: '1' }] }), { auto: true })!
    expect(out.category).toBe('transactional')
    expect(out.params).toEqual([{ key: 'code', sample: '1' }])
  })
  it('asks for the category only when it is left to the writer', () => {
    expect(createPrompt(null)).toContain('"category":"transactional|marketing"')
    expect(createPrompt(kindOf('otp'))).not.toContain('"category"')
    expect(refinePrompt('', { transactional: 'auto', category: 'transactional' })).toContain('currently set to transactional')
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
  it('turns a bare {{otp_code}} the model wrote into a parameter, and drops it from marketing', () => {
    const bare = JSON.stringify({ subject: 'Code {{otp_code}}', previewText: '', blocks: [{ type: 'title', text: '{{otp_code}}', level: 2, align: 'center' }], params: [{ key: 'otp_code', sample: '482910' }] })
    const tx = readAiEmail(bare, { transactional: true })
    expect(tx?.subject).toBe('Code {{param.otp_code}}')
    expect(tx?.params).toEqual([{ key: 'otp_code', sample: '482910' }])
    const mk = readAiEmail(bare, { transactional: false })
    expect(mk?.subject).toBe('Code')
    expect(mk?.params).toEqual([])
  })
  it('removes a custom field the workspace does not have', () => {
    const raw = JSON.stringify({ subject: 's', previewText: '', blocks: [{ type: 'text', text: 'Hi {{custom: "Nope"}}{{custom: "Plan"}}', align: 'left', size: 16 }] })
    const out = readAiEmail(raw, { transactional: false, customFields: ['Plan'] })
    expect(JSON.stringify(out?.doc)).toContain('{{custom: \\"Plan\\"}}')
    expect(JSON.stringify(out?.doc)).not.toContain('Nope')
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

describe('columns and the brand kit', () => {
  const brand = { ...EMPTY_BRAND, name: 'Acme', logoUrl: 'https://cdn.test/logo.png', colors: ['#d9480f', '#111111'], headingFont: 'serif' as const, social: [{ network: 'instagram' as const, url: 'https://instagram.com/acme' }] }
  const answer = JSON.stringify({
    subject: 'News', previewText: '',
    blocks: [
      { type: 'logo', src: 'https://evil.test/x.png' },
      { type: 'columns', layout: '2', cells: [[{ type: 'image', src: 'https://evil.test/i.png' }], [{ type: 'title', text: 'Hi', level: 2 }, { type: 'button', label: 'Go', href: 'https://evil.test/go' }]] },
      { type: 'social', items: [{ network: 'x', url: 'https://x.com/evil' }, { network: 'instagram', url: 'https://instagram.com/evil' }] },
    ],
  })
  it('tells the model about columns, and about the brand only when there is one', () => {
    expect(createPrompt(kindOf('newsletter'))).toContain('"type":"columns"')
    expect(createPrompt(kindOf('newsletter'))).toContain('no brand kit')
    const p = createPrompt(kindOf('newsletter'), 'Acme', { brandKit: brand })
    expect(p).toContain('https://cdn.test/logo.png')
    expect(p).toContain('#d9480f')
    expect(p).toContain('instagram https://instagram.com/acme')
  })
  it('keeps no picture or link the owner never had, inside columns too', () => {
    const out = readAiEmail(answer)!
    const json = JSON.stringify(out.doc.blocks)
    expect(json).not.toContain('evil.test/i.png')
    expect(json).not.toContain('evil.test/go')
    expect(allBlocks(out.doc.blocks).some((b) => b.type === 'columns')).toBe(true)
  })
  it('uses the brand logo, brand social links and brand colours', () => {
    const out = readAiEmail(answer, { brand })!
    const logo = out.doc.blocks.find((b) => b.type === 'logo') as { src: string }
    expect(logo.src).toBe('https://cdn.test/logo.png')
    const social = out.doc.blocks.find((b) => b.type === 'social') as { items: { network: string; url: string }[] }
    expect(social.items).toEqual([{ network: 'instagram', url: 'https://instagram.com/acme' }])
    expect(out.doc.style.buttonColor).toBe('#d9480f')
    expect(out.doc.style.headingFont).toBe('serif')
  })
  it('adds the brand logo to a new email that has none, but not to a refined one', () => {
    const none = JSON.stringify({ blocks: [{ type: 'text', text: 'Hello' }] })
    expect(readAiEmail(none, { brand })!.doc.blocks[0]).toMatchObject({ type: 'logo', src: 'https://cdn.test/logo.png' })
    const original: BlocksDoc = { style: newDocStyle(), blocks: [{ ...newBlock('text'), id: 't1' } as never] }
    expect(readAiEmail(none, { brand, original })!.doc.blocks.some((b) => b.type === 'logo')).toBe(false)
  })
})
