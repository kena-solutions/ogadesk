import { getExampleNumber, parsePhoneNumberFromString, validatePhoneNumberLength } from 'libphonenumber-js/mobile'
import examples from 'libphonenumber-js/examples.mobile.json'
import type { CountryCode } from 'libphonenumber-js/mobile'

// One phone rule for the public form, the live chat, the dashboard and the server: a number is accepted only when
// libphonenumber says it is a real MOBILE number for its country (WhatsApp needs one), e.g. Nigerian numbers must
// start 70/80/81/90/91. The "mobile" metadata keeps the bundle small.

export type PhoneStatus = 'empty' | 'incomplete' | 'invalid' | 'valid'

export interface PhoneCheck {
  status: PhoneStatus
  /** "+2348031234567" when valid, otherwise null. */
  e164: string | null
  /** "0803 123 4567" style, when valid. */
  national?: string
  /** ISO country of the number, when valid. */
  country?: string
}

/** Check an E.164 candidate ("+" and digits). */
export function checkE164(candidate: string): PhoneCheck {
  const s = candidate.trim()
  if (!s || s === '+') return { status: 'empty', e164: null }
  if (!/^\+\d+$/.test(s)) return { status: 'invalid', e164: null }
  const len = validatePhoneNumberLength(s)
  if (len === 'TOO_SHORT') return { status: 'incomplete', e164: null }
  if (len !== undefined) return { status: 'invalid', e164: null }
  const p = parsePhoneNumberFromString(s)
  if (!p || !p.isValid()) return { status: 'invalid', e164: null }
  return { status: 'valid', e164: p.number, national: p.formatNational(), country: p.country }
}

/** An example mobile number for a country, shown as a placeholder ("0802 123 4567"), or '' when unknown. */
export function examplePhone(iso: string): string {
  try {
    return getExampleNumber(iso.toUpperCase() as CountryCode, examples)?.formatNational() ?? ''
  } catch {
    return ''
  }
}
