import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AiError } from '@/lib/ai/types'

const gen = vi.hoisted(() => vi.fn())
const refine = vi.hoisted(() => vi.fn())
const rewrite = vi.hoisted(() => vi.fn())
const role = vi.hoisted(() => vi.fn())
const visible = vi.hoisted(() => ({ list: ['whatsapp'] as string[] }))
vi.mock('@/lib/whatsapp/ai-template', () => ({ generateWhatsappTemplate: gen, refineWhatsappTemplate: refine }))
vi.mock('@/lib/templates/ai-email', async (orig) => ({ ...(await orig<typeof import('@/lib/templates/ai-email')>()), rewriteText: rewrite }))
vi.mock('@/lib/templates/personalize-catalog', async (orig) => ({ ...(await orig<typeof import('@/lib/templates/personalize-catalog')>()), loadPersonalizeCatalog: async () => ({ customFields: [{ name: 'Plan' }], tags: [] }) }))
vi.mock('@/lib/auth/account', () => ({ requireRole: role, toErrorResponse: () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }) }))
vi.mock('@/lib/channels/access', () => ({ channelState: async () => ({ visible: visible.list }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { name: 'Acme' } }), limit: async () => ({ data: [{ id: 'f1', field_name: 'Plan' }] }) }) }) }) }) }))

import { POST } from './route'

const post = (body: unknown) => POST(new Request('http://x/api/whatsapp/templates/ai', { method: 'POST', body: JSON.stringify(body) }))
const out = { payload: { name: 'n', body_text: 'b' }, variable_defaults: { '1': { type: 'static', value: 'x' } } }
let n = 0

beforeEach(() => {
  gen.mockReset(); refine.mockReset(); rewrite.mockReset(); role.mockReset()
  visible.list = ['whatsapp']
  role.mockResolvedValue({ accountId: 'a', userId: `wa${n++}` })
})

describe('POST /api/whatsapp/templates/ai', () => {
  it('drafts a template from a description with the workspace fields', async () => {
    gen.mockResolvedValue(out)
    const res = await post({ mode: 'create', prompt: 'order shipped' })
    expect(await res.json()).toEqual({ template: out.payload, variable_defaults: out.variable_defaults })
    expect(gen).toHaveBeenCalledWith(expect.anything(), 'a', { prompt: 'order shipped', brand: 'Acme', fields: [{ id: 'f1', field_name: 'Plan' }], catalog: { customFields: [{ name: 'Plan' }], tags: [] } })
  })
  it('refines the current form', async () => {
    refine.mockResolvedValue(out)
    const res = await post({ mode: 'refine', current: { body_text: 'hi {{1}} there', locked: true }, instruction: 'shorter' })
    expect(res.status).toBe(200)
    expect(refine).toHaveBeenCalledWith(expect.anything(), 'a', expect.objectContaining({ instruction: 'shorter', lockName: true }))
  })
  it('rewrites a text as a WhatsApp body', async () => {
    rewrite.mockResolvedValue('Shorter')
    expect(await (await post({ mode: 'rewrite', text: 'Long', instruction: 'shorter' })).json()).toEqual({ text: 'Shorter' })
    expect(rewrite).toHaveBeenCalledWith(expect.anything(), 'a', expect.objectContaining({ what: 'a WhatsApp message template' }))
  })
  it('refuses empty or long requests, and workspaces without WhatsApp', async () => {
    expect((await post({ mode: 'create', prompt: ' ' })).status).toBe(400)
    expect((await post({ mode: 'create', prompt: 'x'.repeat(2001) })).status).toBe(400)
    visible.list = ['email']
    expect((await post({ mode: 'create', prompt: 'hi' })).status).toBe(403)
    expect(gen).not.toHaveBeenCalled()
  })
  it('turns AI failures into their code and status, and non-admins away', async () => {
    gen.mockRejectedValue(new AiError('out', { code: 'ai_credits_exhausted', status: 402 }))
    const res = await post({ mode: 'create', prompt: 'hi' })
    expect(res.status).toBe(402)
    expect(await res.json()).toEqual({ error: 'ai_credits_exhausted' })
    role.mockRejectedValue(new Error('no'))
    expect((await post({ mode: 'create', prompt: 'hi' })).status).toBe(403)
  })
})
