import { describe, expect, it } from 'vitest'
import { stripDashes } from './plain-text'

describe('stripDashes', () => {
  it('turns an em dash between clauses into a comma', () => {
    expect(stripDashes("Hi Channel, thanks for checking in — I've noted your interest")).toBe(
      "Hi Channel, thanks for checking in, I've noted your interest",
    )
  })
  it('handles unspaced, en and double-hyphen dashes', () => {
    expect(stripDashes('one—two')).toBe('one, two')
    expect(stripDashes('one – two')).toBe('one, two')
    expect(stripDashes('one -- two')).toBe('one, two')
  })
  it('keeps numeric ranges as a hyphen', () => {
    expect(stripDashes('Open 9–5 daily')).toBe('Open 9-5 daily')
  })
  it('leaves ordinary hyphens and URLs alone', () => {
    expect(stripDashes('A well-known site: https://a-b.com/x-y, -5 degrees')).toBe(
      'A well-known site: https://a-b.com/x-y, -5 degrees',
    )
  })
  it('does not leave a comma before punctuation', () => {
    expect(stripDashes('Wait —')).toBe('Wait,')
    expect(stripDashes('Really — ? Yes')).toBe('Really? Yes')
  })
  it('leaves text without dashes unchanged', () => {
    expect(stripDashes('Hello there. How can I help?')).toBe('Hello there. How can I help?')
  })
})
