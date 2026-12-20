// The words behind "Date & time" broadcast values: greetings, dates and countdowns. Pure (safe in the browser).
// "Today" is the workspace's day, and text is written in the template's language.

import { zonedDayKey } from '@/lib/ai/usage-days'
import { addDays, daysInMonth } from '@/lib/broadcasts/schedule'

export const DATE_TIME_KEYS = ['greeting', 'day', 'month', 'date', 'year', 'date_in', 'days_until', 'end_of_month', 'weekend'] as const
export type DateTimeKey = (typeof DATE_TIME_KEYS)[number]

/** morning, afternoon, evening */
const GREETINGS: Record<string, [string, string, string]> = {
  en: ['Good morning', 'Good afternoon', 'Good evening'],
  fr: ['Bonjour', 'Bon après-midi', 'Bonsoir'],
  es: ['Buenos días', 'Buenas tardes', 'Buenas noches'],
  pt: ['Bom dia', 'Boa tarde', 'Boa noite'],
  ko: ['좋은 아침입니다', '좋은 오후입니다', '좋은 저녁입니다'],
  ar: ['صباح الخير', 'مساء الخير', 'مساء الخير'],
  hi: ['सुप्रभात', 'नमस्कार', 'शुभ संध्या'],
  id: ['Selamat pagi', 'Selamat siang', 'Selamat malam'],
  sw: ['Habari za asubuhi', 'Habari za mchana', 'Habari za jioni'],
}

/** What a missing name is replaced with until the sender types their own. */
const NAME_FALLBACKS: Record<string, string> = {
  en: 'there',
  fr: 'cher client',
  es: 'estimado cliente',
  pt: 'cliente',
  ko: '고객',
  ar: 'عزيزي العميل',
  hi: 'ग्राहक',
  id: 'Kak',
  sw: 'mteja',
}

const baseLanguage = (language: string) => language.split(/[_-]/)[0].toLowerCase()
export const nameFallback = (language: string) => NAME_FALLBACKS[baseLanguage(language)] ?? NAME_FALLBACKS.en

/** A template language ('pt_BR') as a locale Intl accepts. */
function localeFor(language: string): string {
  const tag = language.replace(/_/g, '-')
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(tag).length ? tag : 'en'
  } catch {
    return 'en'
  }
}

const utc = (day: string) => new Date(`${day}T00:00:00Z`)
const format = (day: string, language: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(localeFor(language), { ...options, timeZone: 'UTC' }).format(utc(day))

export const longDate = (day: string, language: string) => format(day, language, { day: 'numeric', month: 'long', year: 'numeric' })
const shortDate = (day: string, language: string) => format(day, language, { weekday: 'long', day: 'numeric', month: 'long' })

/** 0 = Sunday, on the workspace's calendar. */
export const weekdayOf = (now: Date, timeZone: string) => utc(zonedDayKey(now, timeZone)).getUTCDay()

/** Whole days from today to `day`; 0 once it has passed. */
export const daysUntil = (day: string, today: string) => Math.max(0, Math.round((utc(day).getTime() - utc(today).getTime()) / 86_400_000))

/** Full years from `day` to today; 0 for a date still ahead. */
export function yearsSince(day: string, today: string): number {
  const years = Number(today.slice(0, 4)) - Number(day.slice(0, 4))
  return Math.max(0, today.slice(5) < day.slice(5) ? years - 1 : years)
}

export interface Clock {
  now: Date
  timeZone: string
  language: string
}

export function dateTimeValue(key: DateTimeKey, { now, timeZone, language }: Clock, opts: { days?: number; date?: string } = {}): string {
  const today = zonedDayKey(now, timeZone)
  const [year, month] = today.split('-').map(Number)
  switch (key) {
    case 'greeting': {
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now))
      const [morning, afternoon, evening] = GREETINGS[baseLanguage(language)] ?? GREETINGS.en
      return hour >= 5 && hour < 12 ? morning : hour >= 12 && hour < 17 ? afternoon : evening
    }
    case 'day':
      return format(today, language, { weekday: 'long' })
    case 'month':
      return format(today, language, { month: 'long' })
    case 'date':
      return shortDate(today, language)
    case 'year':
      return String(year)
    case 'date_in':
      return shortDate(addDays(today, opts.days ?? 0), language)
    case 'days_until':
      return opts.date ? String(daysUntil(opts.date, today)) : ''
    case 'end_of_month':
      return shortDate(`${today.slice(0, 8)}${daysInMonth(year, month)}`, language)
    case 'weekend': {
      const weekday = utc(today).getUTCDay()
      // On a Sunday it is the weekend we are in.
      const saturday = addDays(today, weekday === 0 ? -1 : 6 - weekday)
      return new Intl.DateTimeFormat(localeFor(language), { day: 'numeric', month: 'long', timeZone: 'UTC' }).formatRange(
        utc(saturday),
        utc(addDays(saturday, 1)),
      )
    }
  }
}
