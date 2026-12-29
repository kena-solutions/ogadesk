import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AiError } from '@/lib/ai/types'

const gen = vi.hoisted(() => vi.fn())
const refine = vi.hoisted(() => vi.fn())
const rewrite = vi.hoisted(() => vi.fn())
const role = vi.hoisted(() => vi.fn())
const enabled = vi.hoisted(() => ({ on: true }))
vi.mock('@/lib/templates/ai-sms', () => ({ generateSms: gen, refineSms: refine }))
vi.mock('@/lib/templates/ai-email', async (orig) => ({ ...(await orig<typeof import('@/lib/templates/ai-email')>()), rewriteText: rewrite }))
vi.mock('@/lib/templates/personalize-catalog', async (orig) => ({ ...(await orig<typeof import('@/lib/templates/personalize-catalog')>()), loadPersonalizeCatalog: async () => ({ customFields: [{ name: 'Plan' }], tags: [] }) }))
vi.mock('@/lib/auth/account', () => ({ requireRole: role, toErrorResponse: () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }) }))
vi.mock('@/lib/channels/gate-cache', () => ({ cachedGate: async (_k: string, f: () => Promise<boolean>) => (enabled.on ? f() : false) }))
vi.mock('@/lib/channels/sms/access', () => ({ smsAccess: async () => ({ enabled: true }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { name: 'Acme' } }), limit: async () => ({ data: [{ field_name: 'Plan' }] }) }) }) }) }) }))

import { POST } from './route'

const post = (body: unknown) => POST(new Request('http://x/api/templates/sms/ai', { method: 'POST', body: JSON.stringify(body) }))
let n = 0

beforeEach(() => {
  gen.mockReset(); refine.mockReset(); rewrite.mockReset(); role.mockReset()
  enabled.on = true
  role.mockResolvedValue({ accountId: 'a', userId: `sms${n++}` })
})

describe('POST /api/templates/sms/ai', () => {
  it('drafts a message and returns the name and category the writer chose', async () => {
    gen.mockResolvedValue({ name: 'Login code', category: 'transactional', body: 'Your code {{param.code}}', params: [{ key: 'code', sample: '1' }] })
    const res = await post({ mode: 'create', prompt: 'a login code', category: 'marketing' })
    expect(await res.json()).toEqual({ name: 'Login code', category: 'transactional', body: 'Your code {{param.code}}', params: [{ key: 'code', sample: '1' }] })
    expect(gen).toHaveBeenCalledWith(expect.anything(), 'a', { prompt: 'a login code', category: 'marketing', brand: 'Acme', catalog: { customFields: [{ name: 'Plan' }], tags: [] } })
  })
  it('refines the current message', async () => {
    refine.mockResolvedValue({ name: '', category: 'marketing', body: 'Short', params: [] })
    const res = await post({ mode: 'refine', body: 'A long message', instruction: 'shorter' })
    expect(res.status).toBe(200)
    expect(refine).toHaveBeenCalledWith(expect.anything(), 'a', { body: 'A long message', instruction: 'shorter', category: 'marketing', brand: 'Acme', catalog: { customFields: [{ name: 'Plan' }], tags: [] } })
  })
  it('rewrites a text as an SMS', async () => {
    rewrite.mockResolvedValue('Shorter')
    expect(await (await post({ mode: 'rewrite', text: 'Long', instruction: 'shorter' })).json()).toEqual({ text: 'Shorter' })
    expect(rewrite).toHaveBeenCalledWith(expect.anything(), 'a', expect.objectContaining({ what: 'an SMS message' }))
  })
  it('refuses bad requests and workspaces without SMS', async () => {
    expect((await post({ mode: 'create', prompt: '' })).status).toBe(400)
    expect((await post({ mode: 'create', prompt: 'x'.repeat(2001) })).status).toBe(400)
    enabled.on = false
    expect((await post({ mode: 'create', prompt: 'hi' })).status).toBe(403)
    expect(gen).not.toHaveBeenCalled()
  })
  it('turns AI failures into their code and status', async () => {
    gen.mockRejectedValue(new AiError('bad', { code: 'ai_bad_output', status: 502 }))
    const res = await post({ mode: 'create', prompt: 'hi' })
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'ai_bad_output' })
  })
})
