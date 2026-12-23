import { describe, expect, it } from 'vitest'

import { smsLength } from './segments'

describe('smsLength', () => {
  it('counts an empty message as no parts', () => {
    expect(smsLength('')).toMatchObject({ parts: 0, remaining: 160, encoding: 'gsm' })
  })
  it('fits 160 basic characters in one part and splits at 161 into parts of 153', () => {
    expect(smsLength('a'.repeat(160))).toMatchObject({ parts: 1, remaining: 0, encoding: 'gsm' })
    expect(smsLength('a'.repeat(161))).toMatchObject({ parts: 2, perPart: 153, remaining: 306 - 161 })
    expect(smsLength('a'.repeat(306)).parts).toBe(2)
    expect(smsLength('a'.repeat(307)).parts).toBe(3)
  })
  it('counts extension characters twice', () => {
    expect(smsLength('€'.repeat(80))).toMatchObject({ length: 160, parts: 1 })
    expect(smsLength('€'.repeat(81)).parts).toBe(2)
    expect(smsLength('{x}').length).toBe(5)
  })
  it('switches the whole message to Unicode for an emoji or other script', () => {
    expect(smsLength('Hello 😀')).toMatchObject({ encoding: 'unicode', length: 8, parts: 1 })
    expect(smsLength('é'.repeat(70))).toMatchObject({ encoding: 'gsm', parts: 1 })
    expect(smsLength('ç')).toMatchObject({ encoding: 'unicode' })
    expect(smsLength('ê'.repeat(70))).toMatchObject({ encoding: 'unicode', parts: 1 })
    expect(smsLength('ê'.repeat(71))).toMatchObject({ encoding: 'unicode', parts: 2, perPart: 67 })
    expect(smsLength('ê'.repeat(135)).parts).toBe(3)
    expect(smsLength('مرحبا')).toMatchObject({ encoding: 'unicode', parts: 1 })
  })
})
