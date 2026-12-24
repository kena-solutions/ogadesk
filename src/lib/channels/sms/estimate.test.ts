import { describe, expect, it } from 'vitest'

import { buildSms, estimate, STOP_LINK_PLACEHOLDER } from './estimate'

describe('buildSms', () => {
  it('fills the name, with a fallback, and ends with a stop link on a one-way sender', () => {
    const text = buildSms('Hi {{first_name | default: "there"}}, sale today', { name: 'Amina Yusuf' }, 'alphanumeric', 'https://x.test/s')
    expect(text).toBe('Hi Amina, sale today\nStop: https://x.test/s')
    expect(buildSms('Hi {{first_name | default: "there"}}', {}, 'alphanumeric', 'L')).toBe('Hi there\nStop: L')
  })
  it('asks to reply STOP on a shortcode, with no link', () => {
    expect(buildSms('Hello', {}, 'shortcode', 'L')).toBe('Hello\nReply STOP to opt out')
  })
  it('never lets typed text run Liquid', () => {
    expect(buildSms('{% assign x = 1 %}{{ secret }}', {}, 'shortcode', 'L')).not.toContain('{%assign')
  })
})

describe('estimate', () => {
  it('counts the opt-out line in the parts', () => {
    const short = estimate('Hi', 'shortcode')
    expect(short.parts).toBe(1)
    const long = estimate('a'.repeat(150), 'alphanumeric')
    expect(long.parts).toBe(2) // 150 + newline + "Stop: " + link is over 160
    expect(long.credits).toBe(2)
    expect(estimate('a'.repeat(150), 'alphanumeric', 3).credits).toBe(6)
    expect(STOP_LINK_PLACEHOLDER.length).toBeGreaterThan(40)
  })
})
