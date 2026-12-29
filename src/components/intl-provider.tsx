'use client'

import { useSyncExternalStore, type ComponentProps } from 'react'
import { NextIntlClientProvider } from 'next-intl'

import { browserTimeZone } from '@/lib/dashboard/overview'

const never = () => () => {}

/**
 * Translations plus the reader's own time zone, so dates and times show as their clock does. Without it next-intl
 * uses the server's zone (UTC). The server render and the first client render both use UTC, then switch.
 */
export function IntlProvider(props: Omit<ComponentProps<typeof NextIntlClientProvider>, 'timeZone'>) {
  const timeZone = useSyncExternalStore(never, browserTimeZone, () => 'UTC')
  return <NextIntlClientProvider {...props} timeZone={timeZone} />
}
