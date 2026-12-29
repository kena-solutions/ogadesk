import { describe, expect, it } from 'vitest'

import { generateWhatsappTemplate, readAiWhatsapp, refineWhatsappTemplate } from './ai-template'

const db = {} as never
const fields = [{ id: 'f1', field_name: 'Course' }]
const good = {
  name: 'Order Update!', category: 'Utility', language: 'en_US', header: 'Order update',
  body: 'Hi {{1}}, your order {{2}} for {{3}} has shipped.',
  variables: [{ source: 'first_name', fallback: 'there', sample: 'Amina' }, { source: 'param', sample: 'A1234' }, { source: 'custom', field: 'course', sample: 'Rust' }],
  footer: 'Thanks', buttons: [{ type: 'url', text: 'Track', url: 'https://shop.example/track' }, { type: 'quick_reply', text: 'Help' }],
}
const reply = (o: unknown) => async () => JSON.stringify(o)

describe('readAiWhatsapp', () => {
  it('turns a good answer into a payload, choices and examples', () => {
    const r = readAiWhatsapp(JSON.stringify(good), { fields, allowedText: 'link https://shop.example/track' })
    if (!r.ok) throw new Error(r.reason)
    expect(r.template.payload).toMatchObject({ name: 'order_update', category: 'Utility', header_type: 'text', header_content: 'Order update', footer_text: 'Thanks' })
    expect(r.template.payload.sample_values).toEqual({ body: ['Amina', 'A1234', 'Rust'] })
    expect(r.template.payload.buttons).toEqual([{ type: 'QUICK_REPLY', text: 'Help' }, { type: 'URL', text: 'Track', url: 'https://shop.example/track' }])
    expect(r.template.variable_defaults).toEqual({
      '1': { type: 'field', value: 'first_name', fallback: 'there' },
      '2': { type: 'static', value: 'A1234' },
      '3': { type: 'custom_field', value: 'f1' },
    })
  })
  it('drops links and numbers the owner never gave, and invented ones', () => {
    const r = readAiWhatsapp(JSON.stringify({ ...good, buttons: [{ type: 'url', text: 'Go', url: 'https://evil.example' }, { type: 'phone', text: 'Call', phone: '+2348000000000' }] }), { fields })
    if (!r.ok) throw new Error(r.reason)
    expect(r.template.payload.buttons).toBeUndefined()
  })
  it('keeps a phone number the owner wrote', () => {
    const r = readAiWhatsapp(JSON.stringify({ ...good, buttons: [{ type: 'phone', text: 'Call us', phone: '+234 800 000 0000' }] }), { fields, allowedText: 'call +234 800 000 0000' })
    if (!r.ok) throw new Error(r.reason)
    expect(r.template.payload.buttons).toEqual([{ type: 'PHONE_NUMBER', text: 'Call us', phone_number: '+234 800 000 0000' }])
  })
  it('renumbers variables the model numbered out of order, keeping each choice with its blank', () => {
    const r = readAiWhatsapp(JSON.stringify({ ...good, body: 'Order {{2}} for {{1}} is ready today.', variables: [{ source: 'first_name', fallback: 'x', sample: 'Amina' }, { source: 'param', sample: 'A1' }] }), { fields })
    if (!r.ok) throw new Error(r.reason)
    expect(r.template.payload.body_text).toBe('Order {{1}} for {{2}} is ready today.')
    expect(r.template.payload.sample_values?.body).toEqual(['A1', 'Amina'])
    expect(r.template.variable_defaults['1']).toEqual({ type: 'static', value: 'A1' })
  })
  it('refuses what Meta would: variable at the edge, too long, no body', () => {
    expect(readAiWhatsapp(JSON.stringify({ ...good, body: '{{1}} your order shipped today' }), { fields }).ok).toBe(false)
    expect(readAiWhatsapp(JSON.stringify({ ...good, body: 'x'.repeat(1100), variables: [] }), { fields }).ok).toBe(false)
    expect(readAiWhatsapp(JSON.stringify({ ...good, body: '' }), { fields }).ok).toBe(false)
    expect(readAiWhatsapp('not json', {}).ok).toBe(false)
  })
  it('turns a missing custom field into a Parameter', () => {
    const r = readAiWhatsapp(JSON.stringify({ ...good, variables: [good.variables[0], good.variables[1], { source: 'custom', field: 'Nope', sample: 'X' }] }), { fields })
    if (!r.ok) throw new Error(r.reason)
    expect(r.template.variable_defaults['3']).toEqual({ type: 'static', value: 'X' })
  })
  it('removes a named tag the model wrote in the body', () => {
    const r = readAiWhatsapp(JSON.stringify({ ...good, body: 'Hi {{1}}, {{otp_code}} your order {{2}} for {{3}} has shipped.' }), { fields })
    if (!r.ok) throw new Error(r.reason)
    expect(r.template.payload.body_text).toBe('Hi {{1}}, your order {{2}} for {{3}} has shipped.')
  })
  it('only allows Utility or Marketing', () => {
    const r = readAiWhatsapp(JSON.stringify({ ...good, category: 'Authentication' }), { fields })
    if (!r.ok) throw new Error(r.reason)
    expect(r.template.payload.category).toBe('Utility')
  })
})

describe('writing', () => {
  it('retries once with the reason, then gives a template', async () => {
    const seen: string[] = []
    const answers = [JSON.stringify({ ...good, body: '{{1}} shipped today' }), JSON.stringify(good)]
    const out = await generateWhatsappTemplate(db, 'a', { prompt: 'order shipped https://shop.example/track', fields }, async (_s, u) => { seen.push(u); return answers.shift()! })
    expect(out.payload.body_text).toContain('{{2}}')
    expect(seen[1]).toContain('previous answer was refused')
  })
  it('fails with ai_bad_output after two bad answers', async () => {
    await expect(generateWhatsappTemplate(db, 'a', { prompt: 'x' }, reply({ body: '' }))).rejects.toMatchObject({ code: 'ai_bad_output' })
  })
  it('refine keeps the locked name and the owner’s own link', async () => {
    const current = { name: 'keep_me', category: 'Utility', body_text: 'Hi {{1}}, thanks for ordering today.', variable_defaults: { '1': { type: 'field' as const, value: 'first_name', fallback: 'there' } }, sample_values: { body: ['Amina'] }, buttons: [{ type: 'URL' as const, text: 'Track', url: 'https://shop.example/track' }] }
    const out = await refineWhatsappTemplate(db, 'a', { current, instruction: 'make it friendlier', lockName: true }, reply({ ...good, name: 'other', body: 'Hi {{1}}, thanks a lot for ordering today!', variables: [good.variables[0]] }))
    expect(out.payload.name).toBe('keep_me')
    expect(out.payload.buttons).toContainEqual({ type: 'URL', text: 'Track', url: 'https://shop.example/track' })
  })
  it('refine needs a body', async () => {
    await expect(refineWhatsappTemplate(db, 'a', { current: { body_text: ' ' }, instruction: 'x' }, reply({}))).rejects.toMatchObject({ code: 'ai_bad_input' })
  })
})
