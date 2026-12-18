import { describe, expect, it } from 'vitest'
import { linkAttrs, linkUrl, matchLink, type ShareLink } from './share-links'

const links: ShareLink[] = [
  { id: 'a', name: 'IG bio', source: 'instagram', medium: 'bio', campaign: 'launch' },
  { id: 'b', name: 'IG any', source: 'instagram' },
  { id: 'c', name: 'Flyer', source: 'print', medium: 'qr' },
]

describe('share links', () => {
  it('builds the url with only the set values', () => {
    expect(linkUrl('https://x/f/1', links[0])).toBe('https://x/f/1?utm_source=instagram&utm_medium=bio&utm_campaign=launch')
    expect(linkUrl('https://x/f/1', null)).toBe('https://x/f/1')
    expect(linkUrl('https://x/f/1', {})).toBe('https://x/f/1')
  })
  it('matches the most specific link, ignoring case', () => {
    expect(matchLink({ source: 'Instagram', medium: 'bio', campaign: 'launch' }, links).id).toBe('a')
    expect(matchLink({ source: 'instagram', medium: 'story' }, links).id).toBe('b')
    expect(matchLink({ source: 'print', medium: 'qr', campaign: 'x' }, links).id).toBe('c')
  })
  it('falls back to default (untagged) or other (tagged, no link)', () => {
    expect(matchLink({}, links).id).toBe('default')
    expect(matchLink(undefined, links).id).toBe('default')
    expect(matchLink({ source: 'tiktok' }, links).id).toBe('other')
  })
  it('builds embed attributes from a link', () => {
    expect(linkAttrs(links[0])).toBe(' data-utm-source="instagram" data-utm-medium="bio" data-utm-campaign="launch"')
    expect(linkAttrs(null)).toBe('')
  })
})
