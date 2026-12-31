import { describe, expect, it } from 'vitest'

import { buildSms, estimate, STOP_LINK_PLACEHOLDER } from './estimate'

describe('buildSms', () => {
  it('fills the name, with a fallback, and ends with a stop link on a one-way sender', () => {
    const text = buildSms('Hi {{first_name | default: "there"}}, sale today', { name: 'Amina Yusuf' }, 'https://x.test/s')
    expect(text).toBe('Hi Amina, sale today\nStop: https://x.test/s')
    expect(buildSms('Hi {{first_name | default: "there"}}', {}, 'L')).toBe('Hi there\nStop: L')
  })
  it('gives every sender the stop link, because nothing reads replies yet', () => {
    expect(buildSms('Hello', {}, 'L')).toBe('Hello\nStop: L')
  })
  it('never lets typed text run Liquid', () => {
    expect(buildSms('{% assign x = 1 %}{{ secret }}', {}, 'L')).not.toContain('{%assign')
  })
})

describe('estimate', () => {
  it('counts the opt-out line in the parts', () => {
    const short = estimate('Hi')
    expect(short.parts).toBe(1)
    const long = estimate('a'.repeat(150))
    expect(long.parts).toBe(2) // 150 + newline + "Stop: " + link is over 160
    expect(long.credits).toBe(2)
    expect(estimate('a'.repeat(150), 3).credits).toBe(6)
    expect(STOP_LINK_PLACEHOLDER.length).toBe('ogadesk.com/u/Ab3dEf9kQ2'.length)
  })
})

describe('trackLinks', () => {
  it('swaps each link for its short form, longest first, even when one is the start of another', async () => {
    const { trackLinks } = await import('./estimate')
    const out = trackLinks('See https://a.test/x and https://a.test/xy now', ['https://a.test/x', 'https://a.test/xy'], (i) => `S${i}`)
    expect(out).toBe('See S0 and S1 now')
  })
})
