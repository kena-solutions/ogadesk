import { describe, expect, it } from 'vitest'

import { generateSms, readAiSms, refineSms } from './ai-sms'

const db = {} as never
const say = (o: unknown) => async () => JSON.stringify(o)

describe('readAiSms', () => {
  it('keeps known tags and removes unknown ones and unasked links', () => {
    const r = readAiSms(JSON.stringify({ body: 'Hi {{first_name | default: "there"}}, see https://evil.example {{weird}} and {{business_name}}' }))
    expect(r?.body).toBe('Hi {{first_name | default: "there"}}, see and {{business_name}}')
  })
  it('keeps a link the owner gave', () => {
    expect(readAiSms(JSON.stringify({ body: 'Pay at https://pay.example/x.' }), { allowed: new Set(['https://pay.example/x']) })?.body).toBe('Pay at https://pay.example/x.')
  })
  it('strips parameters from marketing and keeps them, with examples, in transactional', () => {
    const body = 'Your code is {{param.code}} for {{param.order_id | default: "your order"}}'
    expect(readAiSms(JSON.stringify({ body }))?.body).toBe('Your code is for')
    const t = readAiSms(JSON.stringify({ body, params: [{ key: 'code', sample: '482910' }, { key: 'unused', sample: 'x' }] }), { transactional: true })
    expect(t?.params).toEqual([{ key: 'code', sample: '482910' }, { key: 'order_id', sample: '' }])
  })
  it('turns a bare {{otp_code}} into a parameter (transactional) or removes it (marketing)', () => {
    const raw = JSON.stringify({ body: 'Your code is {{otp_code}}', params: [{ key: 'otp_code', sample: '482910' }] })
    expect(readAiSms(raw, { transactional: true })).toEqual({ body: 'Your code is {{param.otp_code}}', params: [{ key: 'otp_code', sample: '482910' }] })
    expect(readAiSms(raw)?.body).toBe('Your code is')
  })
  it('refuses a non-answer and caps the length', () => {
    expect(readAiSms('nope')).toBeNull()
    expect(readAiSms(JSON.stringify({ body: '   ' }))).toBeNull()
    expect(readAiSms(JSON.stringify({ body: 'a'.repeat(2000) }))?.body).toHaveLength(1600)
  })
})

describe('writing', () => {
  it('generates and retries once on a bad answer', async () => {
    const answers = ['garbage', JSON.stringify({ body: 'Hello from Acme' })]
    const out = await generateSms(db, 'a', { prompt: 'say hello' }, async () => answers.shift()!)
    expect(out).toEqual({ body: 'Hello from Acme', params: [] })
  })
  it('fails after two bad answers', async () => {
    await expect(generateSms(db, 'a', { prompt: 'x' }, async () => 'garbage')).rejects.toMatchObject({ code: 'ai_bad_output' })
  })
  it('refine keeps the owner’s link and needs a message', async () => {
    const out = await refineSms(db, 'a', { body: 'Pay https://pay.example/x now', instruction: 'shorter' }, say({ body: 'Pay https://pay.example/x' }))
    expect(out.body).toBe('Pay https://pay.example/x')
    await expect(refineSms(db, 'a', { body: ' ', instruction: 'x' }, say({}))).rejects.toMatchObject({ code: 'ai_bad_input' })
  })
})
