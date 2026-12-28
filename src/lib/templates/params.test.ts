import { describe, expect, it } from 'vitest'

import { cleanParams, fillParams, missingParams, paramKeysIn, paramTag, parseParamTag } from './params'

describe('params', () => {
  it('writes tags and cleans the fallback', () => {
    expect(paramTag('order_id')).toBe('{{param.order_id}}')
    expect(paramTag('plan', 'your "plan"')).toBe('{{param.plan | default: "your plan"}}')
  })
  it('reads a tag back, whole or without braces', () => {
    expect(parseParamTag('{{param.plan | default: "free"}}')).toEqual({ key: 'plan', fallback: 'free' })
    expect(parseParamTag('param.order_id')).toEqual({ key: 'order_id', fallback: '' })
    expect(parseParamTag('first_name')).toBeNull()
  })
  it('keeps valid unique keys only', () => {
    expect(cleanParams([{ key: 'Order_ID', sample: 'A1' }, { key: 'order_id' }, { key: '9x' }, { key: 'a b' }, null, { key: 'amount', sample: 12 }]))
      .toEqual([{ key: 'order_id', sample: 'A1' }, { key: 'amount', sample: '' }])
    expect(cleanParams('x')).toEqual([])
    expect(cleanParams(Array.from({ length: 30 }, (_, i) => ({ key: `k${i}` })))).toHaveLength(20)
  })
  it('finds the keys in use', () => {
    expect(paramKeysIn('Hi {{param.a}} {{ param.b | default: "x" }}', '{{param.a}} {{first_name}}')).toEqual(['a', 'b'])
  })
  it('fills values, fallbacks and escapes html', () => {
    expect(fillParams('Order {{param.id}} for {{param.who | default: "you"}}', { id: 'A1' })).toBe('Order A1 for you')
    expect(fillParams('{{param.id}}', { id: '<b>"x"</b>' }, { html: true })).toBe('&lt;b&gt;&quot;x&quot;&lt;/b&gt;')
    expect(fillParams('{{param.id}}', { id: 'a\r\nb\u0000' })).toBe('a b')
    expect(fillParams('{{param.id}}', { id: 'x'.repeat(500) })).toHaveLength(200)
    expect(fillParams('{{param.id}}', { id: 42 })).toBe('42')
    expect(fillParams('{{first_name}}', {})).toBe('{{first_name}}')
  })
  it('names the missing parameters', () => {
    const p = [{ key: 'a', sample: '' }, { key: 'b', sample: '' }]
    expect(missingParams(p, { a: 'x' })).toEqual(['b'])
    expect(missingParams(p, { a: ' ', b: 3 })).toEqual(['a'])
    expect(missingParams(p, null)).toEqual(['a', 'b'])
  })
})
