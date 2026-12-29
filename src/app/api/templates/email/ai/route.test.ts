import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AiError } from '@/lib/ai/types'

const gen = vi.hoisted(() => vi.fn())
const refine = vi.hoisted(() => vi.fn())
const rewrite = vi.hoisted(() => vi.fn())
const role = vi.hoisted(() => vi.fn())
vi.mock('@/lib/templates/ai-email', async (orig) => ({ ...(await orig<typeof import('@/lib/templates/ai-email')>()), generateEmail: gen, refineEmail: refine, rewriteText: rewrite }))
vi.mock('@/lib/auth/account', () => ({ requireRole: role, toErrorResponse: () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }) }))
vi.mock('@/lib/templates/personalize-catalog', async (orig) => ({ ...(await orig<typeof import('@/lib/templates/personalize-catalog')>()), loadPersonalizeCatalog: async () => ({ customFields: [{ name: 'Plan' }], tags: ['VIP'] }) }))
vi.mock('@/lib/brand/store', () => ({ getBrand: async () => null }))
vi.mock('@/lib/channels/access', () => ({ channelState: async () => ({ visible: ['email'] }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { name: 'Acme' } }), limit: async () => ({ data: [{ field_name: 'Plan' }] }) }) }) }) }) }))

import { POST } from './route'

const post = (body: unknown) => POST(new Request('http://x/api/templates/email/ai', { method: 'POST', body: JSON.stringify(body) }))
const email = { name: 'Code', category: 'transactional', subject: 's', previewText: 'p', doc: { style: {}, blocks: [] }, params: [{ key: 'code', sample: '1' }] }
let n = 0

beforeEach(() => {
  gen.mockReset(); refine.mockReset(); rewrite.mockReset(); role.mockReset()
  role.mockResolvedValue({ accountId: 'a', userId: `u${n++}` }) // a new person each time, so the rate limit does not interfere
})

describe('POST /api/templates/email/ai', () => {
  it('creates an email from a kind and a description', async () => {
    gen.mockResolvedValue(email)
    const res = await post({ mode: 'create', kind: 'otp', prompt: 'a code for Acme' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ name: 'Code', category: 'transactional', subject: 's', blocks: { blocks: [] }, params: [{ key: 'code', sample: '1' }] })
    expect(gen).toHaveBeenCalledWith(expect.anything(), 'a', { kind: 'otp', prompt: 'a code for Acme', brand: 'Acme', catalog: { customFields: [{ name: 'Plan' }], tags: ['VIP'] }, brandKit: null, category: 'marketing' })
  })
  it('refines the document it is given', async () => {
    refine.mockResolvedValue(email)
    const res = await post({ mode: 'refine', blocks: { blocks: [1] }, instruction: 'shorter' })
    expect(res.status).toBe(200)
    expect(refine).toHaveBeenCalledWith(expect.anything(), 'a', { doc: { blocks: [1] }, instruction: 'shorter', brand: 'Acme', catalog: { customFields: [{ name: 'Plan' }], tags: ['VIP'] }, brandKit: null, transactional: false, category: 'marketing' })
  })
  it('rewrites one text', async () => {
    rewrite.mockResolvedValue('Shorter text')
    const res = await post({ mode: 'rewrite', text: 'A long text', instruction: 'shorter' })
    expect(await res.json()).toEqual({ text: 'Shorter text' })
    expect(rewrite).toHaveBeenCalledWith(expect.anything(), 'a', { text: 'A long text', instruction: 'shorter', brand: 'Acme' })
    expect((await post({ mode: 'rewrite', text: 'x', instruction: ' ' })).status).toBe(400)
    expect((await post({ mode: 'rewrite', text: 'x'.repeat(5001), instruction: 'shorter' })).status).toBe(400)
  })
  it('refuses an empty or over-long request without calling the model', async () => {
    expect((await post({ mode: 'create', prompt: '   ' })).status).toBe(400)
    const long = await post({ mode: 'create', prompt: 'x'.repeat(2001) })
    expect(long.status).toBe(400)
    expect(await long.json()).toEqual({ error: 'too_long' })
    expect(gen).not.toHaveBeenCalled()
  })
  it('turns AI failures into their code and status', async () => {
    gen.mockRejectedValue(new AiError('out', { code: 'ai_credits_exhausted', status: 402 }))
    const res = await post({ mode: 'create', prompt: 'hi' })
    expect(res.status).toBe(402)
    expect(await res.json()).toEqual({ error: 'ai_credits_exhausted' })
  })
  it('needs an admin', async () => {
    role.mockRejectedValue(new Error('no'))
    expect((await post({ mode: 'create', prompt: 'hi' })).status).toBe(403)
  })
  it('stops one person asking more than ten times a minute', async () => {
    role.mockResolvedValue({ accountId: 'a', userId: 'greedy' })
    gen.mockResolvedValue(email)
    const codes: number[] = []
    for (let i = 0; i < 12; i++) codes.push((await post({ mode: 'create', prompt: 'hi' })).status)
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true)
    expect(codes[10]).toBe(429)
  })
})
