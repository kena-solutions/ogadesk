import { describe, expect, it } from 'vitest'

import { suggestTlds } from './tld-suggest'
import { joinUrl, splitUrl } from './url-parts'

describe('suggestTlds', () => {
  it('offers common TLDs for a bare name', () => {
    expect(suggestTlds('acme').slice(0, 3)).toEqual(['acme.com', 'acme.org', 'acme.net'])
  })
  it('completes a partial TLD, including two-part ones', () => {
    expect(suggestTlds('acme.c')).toEqual(expect.arrayContaining(['acme.com', 'acme.co', 'acme.co.uk']))
    expect(suggestTlds('acme.co.u')).toEqual(['acme.co.uk'])
  })
  it('does not repeat a finished host', () => {
    expect(suggestTlds('acme.org')).not.toContain('acme.org')
  })
  it('stays quiet in paths, templates, ports, IPs and empty input', () => {
    for (const v of ['', 'acme.com/pricing', '{{url}}', 'acme:8080', '192.168.1.1', 'a b']) expect(suggestTlds(v)).toEqual([])
  })
})

describe('splitUrl / joinUrl', () => {
  it('splits a web scheme off', () => {
    expect(splitUrl('http://a.com/x')).toEqual({ scheme: 'http', rest: 'a.com/x' })
    expect(splitUrl('a.com')).toEqual({ scheme: null, rest: 'a.com' })
  })
  it('joins with the chosen scheme, and a pasted scheme wins', () => {
    expect(joinUrl('https', 'a.com')).toBe('https://a.com')
    expect(joinUrl('https', 'http://a.com')).toBe('http://a.com')
    expect(joinUrl('http', '')).toBe('')
  })
  it('leaves other schemes and templated values alone', () => {
    expect(joinUrl('https', 'ftp://a.com')).toBe('ftp://a.com')
    expect(joinUrl('https', '{{url}}')).toBe('{{url}}')
  })
})
