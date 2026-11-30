import { describe, expect, it } from 'vitest'

import { writableCalendars } from './google-calendars'

describe('writableCalendars', () => {
  it('keeps writable calendars, primary first', () => {
    const out = writableCalendars({
      items: [
        { id: 'team@x.com', summary: 'Team', accessRole: 'writer' },
        { id: 'holidays', summary: 'Holidays', accessRole: 'reader' },
        { id: 'me@x.com', summary: 'me@x.com', primary: true, accessRole: 'owner' },
        { id: 'gone', summary: 'Gone', accessRole: 'owner', deleted: true },
      ],
    })
    expect(out.map((c) => c.id)).toEqual(['me@x.com', 'team@x.com'])
  })
  it('handles junk', () => {
    expect(writableCalendars(null)).toEqual([])
    expect(writableCalendars({ items: 'x' })).toEqual([])
  })
})
