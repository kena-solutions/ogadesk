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
    const t = readAiSms(JSON.stringify({ category: 'transactional', body, params: [{ key: 'code', sample: '482910' }, { key: 'unused', sample: 'x' }] }))
    expect(t?.params).toEqual([{ key: 'code', sample: '482910' }, { key: 'order_id', sample: '10234' }])
    const m = readAiSms(JSON.stringify({ category: 'marketing', body: 'Big sale {{param.code}} today' }))
    // parameters in the answer make it transactional, never a stripped marketing message
    expect(m).toMatchObject({ category: 'transactional', body: 'Big sale {{param.code}} today', params: [{ key: 'code', sample: '482910' }] })
  })
  it('turns a bare {{otp_code}} into a parameter (transactional) or removes it (marketing)', () => {
    const raw = JSON.stringify({ body: 'Your code is {{otp_code}}', params: [{ key: 'otp_code', sample: '482910' }] })
    expect(readAiSms(raw)).toEqual({ name: '', category: 'transactional', body: 'Your code is {{param.otp_code}}', params: [{ key: 'otp_code', sample: '482910' }] })
    expect(readAiSms(JSON.stringify({ category: 'marketing', body: 'Your code is {{otp_code}}' }))).toMatchObject({ category: 'marketing', body: 'Your code is', params: [] })
  })
  it('takes the category and a clean name from the answer, and falls back to the current category', () => {
    expect(readAiSms(JSON.stringify({ name: '  "Weekend\nsale" ', category: 'marketing', body: 'Hi' }), { category: 'transactional' })).toMatchObject({ name: 'Weekend sale', category: 'marketing' })
    expect(readAiSms(JSON.stringify({ category: 'nonsense', body: 'Hi' }), { category: 'transactional' })?.category).toBe('transactional')
    expect(readAiSms(JSON.stringify({ body: 'Hi' }))?.category).toBe('marketing')
    expect(readAiSms(JSON.stringify({ name: 'x'.repeat(200), body: 'Hi' }))?.name).toHaveLength(60)
  })
  it('refuses a non-answer and caps the length', () => {
    expect(readAiSms('nope')).toBeNull()
    expect(readAiSms(JSON.stringify({ body: '   ' }))).toBeNull()
    expect(readAiSms(JSON.stringify({ body: 'a'.repeat(2000) }))?.body).toHaveLength(1600)
  })
})

describe('writing', () => {
  it('a marketing picker with an OTP request ends up transactional with an example', async () => {
    const out = await generateSms(db, 'a', { prompt: 'send a one-time code', category: 'marketing' }, say({ name: 'Login code', category: 'transactional', body: 'Acme: your code is {{otp_code}}', params: [{ key: 'otp_code', sample: '482910' }] }))
    expect(out).toEqual({ name: 'Login code', category: 'transactional', body: 'Acme: your code is {{param.otp_code}}', params: [{ key: 'otp_code', sample: '482910' }] })
  })
  it('a transactional picker with a promo ends up marketing without parameters', async () => {
    const out = await refineSms(db, 'a', { body: 'Code {{param.code}}', instruction: 'make it a 50% off promo', category: 'transactional' }, say({ category: 'marketing', body: 'Acme: 50% off this weekend', params: [] }))
    expect(out).toMatchObject({ category: 'marketing', params: [] })
  })
  it('generates and retries once on a bad answer', async () => {
    const answers = ['garbage', JSON.stringify({ body: 'Hello from Acme' })]
    const out = await generateSms(db, 'a', { prompt: 'say hello' }, async () => answers.shift()!)
    expect(out).toEqual({ name: '', category: 'marketing', body: 'Hello from Acme', params: [] })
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
