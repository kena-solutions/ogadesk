import { describe, expect, it } from 'vitest'

import { currentReturnPath, safeReturnPath } from './return-to'

describe('currentReturnPath', () => {
  it('is null outside a browser', () => {
    expect(currentReturnPath()).toBeNull()
  })
})

describe('safeReturnPath', () => {
  it('accepts a path on this site, with its query', () => {
    expect(safeReturnPath('/broadcasts/sms/new?resume=1')).toBe('/broadcasts/sms/new?resume=1')
  })
  it('rejects anything that could leave the site', () => {
    for (const bad of ['//evil.com', 'https://evil.com', '/\\evil.com', 'javascript:alert(1)', '', null, 5, '/a\nb', 'broadcasts']) expect(safeReturnPath(bad)).toBeNull()
  })
})
