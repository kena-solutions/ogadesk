import { describe, expect, it, vi } from 'vitest'

import { deleteCalendarEvent, patchCalendarEvent } from './google-calendar'

const reply = (status: number, body: unknown = {}) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe('patchCalendarEvent', () => {
  it('sends the new title and time and tells the guests', async () => {
    const f = reply(200)
    await patchCalendarEvent('tok', 'primary', 'ev1', { title: 'New', startIso: '2030-01-01T10:00:00.000Z', endIso: '2030-01-01T10:30:00.000Z', timezone: 'Africa/Lagos' }, f)
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toContain('/calendars/primary/events/ev1?sendUpdates=all')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toMatchObject({ summary: 'New', start: { dateTime: '2030-01-01T10:00:00.000Z', timeZone: 'Africa/Lagos' } })
  })
  it('throws when Google refuses', async () => {
    await expect(patchCalendarEvent('tok', 'primary', 'ev1', { title: 'x' }, reply(403, { error: { message: 'no' } }))).rejects.toThrow('Google Calendar: no')
  })
})

describe('deleteCalendarEvent', () => {
  it('deletes the event', async () => {
    const f = reply(200)
    await deleteCalendarEvent('tok', 'primary', 'ev1', f)
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].method).toBe('DELETE')
  })
  it('treats an event that is already gone as deleted', async () => {
    await expect(deleteCalendarEvent('tok', 'primary', 'ev1', reply(410))).resolves.toBeUndefined()
    await expect(deleteCalendarEvent('tok', 'primary', 'ev1', reply(404))).resolves.toBeUndefined()
  })
  it('throws on other errors', async () => {
    await expect(deleteCalendarEvent('tok', 'primary', 'ev1', reply(500))).rejects.toThrow()
  })
})
