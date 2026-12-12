import { describe, expect, it } from 'vitest'

import { allCalendars, writableCalendars } from './google-calendars'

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

describe('allCalendars', () => {
  it('lists every calendar with what the person may do to it', () => {
    const out = allCalendars({
      items: [
        { id: 'holidays', summary: 'Holidays', accessRole: 'reader' },
        { id: 'team@x.com', summary: 'Team', accessRole: 'owner', backgroundColor: '#fff' },
        { id: 'me@x.com', summary: 'me@x.com', primary: true, accessRole: 'owner' },
        { id: 'gone', summary: 'Gone', accessRole: 'owner', deleted: true },
      ],
    })
    expect(out.map((c) => c.id)).toEqual(['me@x.com', 'holidays', 'team@x.com'])
    expect(out.find((c) => c.id === 'me@x.com')).toMatchObject({ canWrite: true, canManage: false })
    expect(out.find((c) => c.id === 'team@x.com')).toMatchObject({ canWrite: true, canManage: true, color: '#fff' })
    expect(out.find((c) => c.id === 'holidays')).toMatchObject({ canWrite: false, canManage: false })
  })
})
