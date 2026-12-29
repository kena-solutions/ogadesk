import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createFormatter, useTimeZone } from 'next-intl'

vi.mock('@/lib/dashboard/overview', () => ({ browserTimeZone: () => 'Africa/Lagos' }))

import { IntlProvider } from './intl-provider'

const Zone = () => <>{useTimeZone()}</>

describe('IntlProvider', () => {
  it('renders in UTC on the server, so the first client render matches', () => {
    expect(renderToString(<IntlProvider locale="en" messages={{}}><Zone /></IntlProvider>)).toBe('UTC')
  })

  it('the reader zone keeps a local midnight on its own day, which UTC would not', () => {
    const midnight = new Date('2026-12-28T23:00:00Z') // 00:00 on the 29th in Lagos
    const day = (timeZone: string) => createFormatter({ locale: 'en', timeZone }).dateTime(midnight, { day: 'numeric', month: 'short' })
    expect(day('Africa/Lagos')).toBe('Dec 29')
    expect(day('UTC')).toBe('Dec 28')
  })
})
