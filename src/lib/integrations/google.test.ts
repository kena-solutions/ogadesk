import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/platform-config', () => ({ metaValue: async (k: string) => (k === 'GOOGLE_OAUTH_CLIENT_ID' ? 'cid' : 'csecret') }))
vi.mock('@/lib/integrations/credentials', () => ({ resolveCredentials: async () => ({ mode: 'platform', source: 'platform', values: { client_id: 'cid', client_secret: 'csecret' } }) }))
const recorded: unknown[] = []
vi.mock('@/lib/calendar/bookings', () => ({ recordBooking: async (...a: unknown[]) => { recorded.push(a) } }))
import { authUrl, exchangeCode, signState, verifyState } from './google-oauth'
import { calendarConfig, freeSlots, runCalendarTool, zonedToUtc, formatLocal } from '@/lib/ai/tools/executors/google-calendar'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const db = { from: () => ({ update: () => ({ eq: async () => ({}) }), select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { account_id: 'acct' } }) }) }) }) } as unknown as SupabaseClient

describe('OAuth state', () => {
  it('round-trips, and rejects tampering, a wrong secret and expiry', async () => {
    const t = await signState({ aid: 'a', uid: 'u' }, 'secret', 1000)
    expect(await verifyState(t, 'secret', 1100)).toMatchObject({ aid: 'a', uid: 'u' })
    expect(await verifyState(t, 'other', 1100)).toBeNull()
    expect(await verifyState(t, 'secret', 1000 + 601)).toBeNull()
    const [b, s] = t.split('.')
    expect(await verifyState(`${b}x.${s}`, 'secret', 1100)).toBeNull()
    expect(await verifyState('garbage', 'secret')).toBeNull()
  })
  it('builds a consent URL with offline access and calendar access (no contacts)', () => {
    const u = new URL(authUrl('cid', 'https://x/cb', 'st'))
    expect(u.searchParams.get('access_type')).toBe('offline')
    expect(u.searchParams.get('scope')).toContain('auth/calendar.events ')
    expect(u.searchParams.get('scope')).not.toContain('contacts')
  })
  it('requires a refresh token and reads the email', async () => {
    const idt = `h.${btoa(JSON.stringify({ email: 'a@b.com' }))}.s`
    const ok = vi.fn(async () => json(200, { refresh_token: 'r', access_token: 'a', expires_in: 3600, id_token: idt, scope: 'x' })) as unknown as typeof fetch
    expect(await exchangeCode({ code: 'c', clientId: 'i', clientSecret: 's', redirectUri: 'u' }, ok)).toMatchObject({ refreshToken: 'r', email: 'a@b.com' })
    const none = vi.fn(async () => json(200, { access_token: 'a' })) as unknown as typeof fetch
    await expect(exchangeCode({ code: 'c', clientId: 'i', clientSecret: 's', redirectUri: 'u' }, none)).rejects.toThrow(/refresh token/)
  })
})

describe('time zones and slots', () => {
  it('converts wall-clock time in Lagos (UTC+1) and New York (DST)', () => {
    expect(new Date(zonedToUtc('2026-12-01', '09:00', 'Africa/Lagos')).toISOString()).toBe('2026-12-01T08:00:00.000Z')
    expect(new Date(zonedToUtc('2026-07-01', '09:00', 'America/New_York')).toISOString()).toBe('2026-07-01T13:00:00.000Z')
    expect(formatLocal(Date.parse('2026-12-01T08:30:00Z'), 'Africa/Lagos')).toEqual({ date: '2026-12-01', time: '09:30' })
  })
  it('skips busy periods, weekends and the past', () => {
    const cfg = calendarConfig({ timezone: 'Africa/Lagos', slot_minutes: 60, day_start: '09:00', day_end: '12:00' })
    const busy = [{ start: Date.parse('2026-12-01T09:30:00Z'), end: Date.parse('2026-12-01T10:30:00Z') }] // 10:30-11:30 Lagos
    const out = freeSlots(cfg, '2026-12-04', 3, busy, 0) // Fri, Sat, Sun
    expect(out.map((d) => d.date)).toEqual(['2026-12-04'])
    const tue = freeSlots(cfg, '2026-12-01', 1, busy, 0)[0]
    expect(tue.times).toEqual(['09:00']) // 10:00 and 11:00 overlap the busy block
    expect(freeSlots(cfg, '2026-12-01', 1, [], Date.parse('2026-12-01T08:45:00Z'))[0].times).toEqual(['11:00'])
  })
})

describe('runCalendarTool', () => {
  const integ = { id: 'i1', config: { timezone: 'Africa/Lagos', slot_minutes: 30, day_start: '09:00', day_end: '11:00' } }
  const now = () => Date.parse('2026-12-01T06:00:00Z')
  const mk = (busy: unknown[]) => vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('oauth2.googleapis.com')) return json(200, { access_token: 'tok', expires_in: 3600 })
    if (url.endsWith('/freeBusy')) return json(200, { calendars: { primary: { busy } } })
    if (url.includes('/events')) return json(200, { htmlLink: 'https://cal/e1', _body: init?.body })
    return json(404, {})
  })

  it('lists free slots', async () => {
    const f = mk([{ start: '2026-12-01T08:00:00Z', end: '2026-12-01T08:30:00Z' }])
    const r = await runCalendarTool(db, { ...integ, id: 'a' }, { refresh_token: 'r' }, 'check_availability', { date: '2026-12-01' }, f as unknown as typeof fetch, now)
    expect(r.isError).toBe(false)
    expect(r.text).toContain('2026-12-01 (Tue): 09:30, 10:00, 10:30')
  })
  it('books a free time, refuses a taken one and the past', async () => {
    const ok = mk([])
    const r = await runCalendarTool(db, { ...integ, id: 'b' }, { refresh_token: 'r' }, 'create_event', { start: '2026-12-01T10:00', title: 'Ada', customer_email: 'ada@x.com' }, ok as unknown as typeof fetch, now)
    expect(r.text).toContain('Booked "Ada" on 2026-12-01 at 10:00')
    expect(r.text).toContain('invitation')
    const taken = mk([{ start: '2026-12-01T09:00:00Z', end: '2026-12-01T09:30:00Z' }])
    expect((await runCalendarTool(db, { ...integ, id: 'c' }, { refresh_token: 'r' }, 'create_event', { start: '2026-12-01T10:00', title: 'Ada' }, taken as unknown as typeof fetch, now)).text).toMatch(/no longer free/)
    expect((await runCalendarTool(db, { ...integ, id: 'd' }, { refresh_token: 'r' }, 'create_event', { start: '2026-11-01T10:00', title: 'Ada' }, ok as unknown as typeof fetch, now)).text).toMatch(/past/)
  })
  it('checks every ticked calendar and books into the one chosen', async () => {
    const multi = { id: 'mc', config: { ...integ.config, calendar_id: 'me@x.com', calendars: [{ id: 'me@x.com', name: 'Me', primary: true }, { id: 'team@x.com', name: 'Team' }] } }
    const urls: string[] = []
    let freeBusyBody: { items?: { id: string }[] } = {}
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('oauth2.googleapis.com')) return json(200, { access_token: 'tok', expires_in: 3600 })
      if (url.endsWith('/freeBusy')) {
        freeBusyBody = JSON.parse(String(init?.body ?? '{}'))
        return json(200, { calendars: { 'me@x.com': { busy: [] }, 'team@x.com': { busy: [{ start: '2026-12-01T08:00:00Z', end: '2026-12-01T08:30:00Z' }] } } })
      }
      if (url.includes('/events')) {
        urls.push(url)
        return json(200, { id: 'ev9', htmlLink: 'https://cal/e9' })
      }
      return json(404, {})
    }) as unknown as typeof fetch
    // A busy block on the second calendar takes the slot away.
    const free = await runCalendarTool(db, { ...multi, id: 'mc1' }, { refresh_token: 'r' }, 'check_availability', { date: '2026-12-01' }, f, now)
    expect(freeBusyBody.items?.map((i) => i.id)).toEqual(['me@x.com', 'team@x.com'])
    expect(free.text).toContain('09:30, 10:00, 10:30')
    // Booking into a ticked calendar goes there; the default is used when none is named; an unknown one is refused.
    const chosen = await runCalendarTool(db, { ...multi, id: 'mc2' }, { refresh_token: 'r' }, 'create_event', { start: '2026-12-01T10:00', title: 'Ada', calendar_id: 'team@x.com' }, f, now)
    expect(chosen.isError).toBe(false)
    expect(urls[0]).toContain('/calendars/team%40x.com/events')
    await runCalendarTool(db, { ...multi, id: 'mc3' }, { refresh_token: 'r' }, 'create_event', { start: '2026-12-01T10:00', title: 'Ada' }, f, now)
    expect(urls[1]).toContain('/calendars/me%40x.com/events')
    const refused = await runCalendarTool(db, { ...multi, id: 'mc4' }, { refresh_token: 'r' }, 'create_event', { start: '2026-12-01T10:00', title: 'Ada', calendar_id: 'other@x.com' }, f, now)
    expect(refused.isError).toBe(true)
    expect(refused.text).toMatch(/not enabled/)
  })
  it('adds a Meet link on request and says who booked it', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = []
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('oauth2.googleapis.com')) return json(200, { access_token: 'tok', expires_in: 3600 })
      if (url.endsWith('/freeBusy')) return json(200, { calendars: { primary: { busy: [] } } })
      if (url.includes('/events')) {
        calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) })
        return json(200, { id: 'ev1', htmlLink: 'https://cal/e1', hangoutLink: 'https://meet.google.com/abc-defg-hij' })
      }
      return json(404, {})
    }) as unknown as typeof fetch
    const staff = { accountId: 'acct', source: 'staff' as const, actorName: 'Kena', conversationId: 'c1' }
    const r = await runCalendarTool(db, { ...integ, id: 'm' }, { refresh_token: 'r' }, 'create_event', { start: '2026-12-01T10:00', title: 'Ada', create_meet: true, duration_minutes: 40 }, f, now, staff)
    expect(calls[0]!.url).toContain('conferenceDataVersion=1')
    expect(calls[0]!.body.conferenceData).toMatchObject({ createRequest: { conferenceSolutionKey: { type: 'hangoutsMeet' } } })
    expect(String(calls[0]!.body.description)).toContain('Booked by Kena from OgaDesk.')
    expect(r.text).toContain('Meeting link: https://meet.google.com/abc-defg-hij')
    expect(r.data).toMatchObject({ kind: 'booking', minutes: 40, meetLink: 'https://meet.google.com/abc-defg-hij' })
    expect(recorded.length).toBeGreaterThan(0)
    // No Meet unless asked for; the AI is named as the booker, and an approving teammate too.
    calls.length = 0
    await runCalendarTool(db, { ...integ, id: 'n' }, { refresh_token: 'r' }, 'create_event', { start: '2026-12-01T10:00', title: 'Ada' }, f, now, { accountId: 'acct', source: 'ai', approvedByName: 'Kena' })
    expect(calls[0]!.url).not.toContain('conferenceDataVersion')
    expect(calls[0]!.body.conferenceData).toBeUndefined()
    expect(String(calls[0]!.body.description)).toContain('Booked by the OgaDesk AI assistant (approved by Kena).')
  })
  it('asks to reconnect when the refresh token is gone', async () => {
    const r = await runCalendarTool(db, { ...integ, id: 'e' }, {}, 'check_availability', { date: '2026-12-01' }, vi.fn() as unknown as typeof fetch, now)
    expect(r).toMatchObject({ isError: true })
    expect(r.text).toMatch(/connected again/)
  })
})
