// What a bank account looks like in each country, and how payout details are validated and stored.
// Pure, used by both the form and the server.

export type ExtraField = 'swift' | 'routing_number' | 'sort_code' | 'ifsc'

export interface AccountFormat {
  /** What `account_number` is called there. */
  numberLabel: 'accountNumber' | 'iban'
  pattern: RegExp
  /** Extra inputs, in order; `required` ones must be filled. */
  extra: { key: ExtraField; required: boolean; pattern: RegExp }[]
}

const SWIFT = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/
const GENERIC = /^[A-Z0-9-]{6,34}$/

const IBAN_COUNTRIES = new Set([
  'AD', 'AE', 'AL', 'AT', 'AZ', 'BA', 'BE', 'BG', 'BH', 'BR', 'CH', 'CY', 'CZ', 'DE', 'DK', 'DO', 'EE', 'ES', 'FI', 'FO', 'FR', 'GE', 'GI', 'GL',
  'GR', 'HR', 'HU', 'IE', 'IL', 'IS', 'IT', 'JO', 'KW', 'KZ', 'LB', 'LI', 'LT', 'LU', 'LV', 'MC', 'MD', 'ME', 'MK', 'MR', 'MT', 'MU', 'NL', 'NO',
  'PK', 'PL', 'PS', 'PT', 'QA', 'RO', 'RS', 'SA', 'SE', 'SI', 'SK', 'SM', 'TN', 'TR', 'UA', 'VA', 'XK',
])

export function accountFormat(country: string | null | undefined): AccountFormat {
  const c = country ?? ''
  if (c === 'US') return { numberLabel: 'accountNumber', pattern: /^\d{4,17}$/, extra: [{ key: 'routing_number', required: true, pattern: /^\d{9}$/ }] }
  if (c === 'GB') return { numberLabel: 'accountNumber', pattern: /^\d{8}$/, extra: [{ key: 'sort_code', required: true, pattern: /^\d{6}$/ }] }
  if (c === 'IN') return { numberLabel: 'accountNumber', pattern: /^\d{9,18}$/, extra: [{ key: 'ifsc', required: true, pattern: /^[A-Z]{4}0[A-Z0-9]{6}$/ }] }
  if (c === 'NG') return { numberLabel: 'accountNumber', pattern: /^\d{10}$/, extra: [] }
  if (IBAN_COUNTRIES.has(c)) return { numberLabel: 'iban', pattern: IBAN, extra: [{ key: 'swift', required: false, pattern: SWIFT }] }
  return { numberLabel: 'accountNumber', pattern: GENERIC, extra: [{ key: 'swift', required: false, pattern: SWIFT }] }
}

export interface PayoutDetails {
  bank_name: string
  account_name: string
  account_number: string
  country?: string
  currency?: string
  bank_code?: string
  bank_type?: string
  swift?: string
  routing_number?: string
  sort_code?: string
  ifsc?: string
  /** Set by the server only: the provider confirmed the name on the account. */
  verified?: boolean
  verified_at?: string
  updated_at?: string
}

/** The i18n key (under Partner.payout.errors) of the first thing wrong. */
export type PayoutDetailsError = 'country' | 'bank' | 'name' | 'number' | ExtraField

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const code = (v: unknown, max: number): string => text(v, max * 2).replace(/\s+/g, '').toUpperCase().slice(0, max)

/**
 * Cleans what the browser sent. `verified`, `currency` and timestamps are never taken from it.
 * All empty = clear (returns an object with empty strings). `needName` is false when the server will
 * look the name up itself.
 */
export function parsePayoutDetails(raw: unknown, needName = true): { ok: true; value: PayoutDetails } | { ok: false; error: PayoutDetailsError | 'invalid' } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'invalid' }
  const p = raw as Record<string, unknown>
  const value: PayoutDetails = { bank_name: text(p.bank_name, 80), account_name: text(p.account_name, 80), account_number: text(p.account_number, 60).replace(/\s+/g, '').slice(0, 34) }
  const bankCode = text(p.bank_code, 40)
  if (!value.bank_name && !value.account_name && !value.account_number && !bankCode) return { ok: true, value }

  const country = text(p.country, 2).toUpperCase()
  if (country && !/^[A-Z]{2}$/.test(country)) return { ok: false, error: 'country' }
  if (country) value.country = country
  if (bankCode) value.bank_code = bankCode
  if (!value.bank_name && !bankCode) return { ok: false, error: 'bank' }
  if (needName && !value.account_name) return { ok: false, error: 'name' }

  const format = accountFormat(country)
  // Without a country (an old page), keep the loose rule that applied before.
  if (country) value.account_number = value.account_number.toUpperCase()
  const pattern = country ? format.pattern : /^[A-Za-z0-9-]{6,34}$/
  // A bank picked from a provider list may be mobile money, where the "number" is a phone number.
  if (!(bankCode ? /^[A-Za-z0-9-]{6,34}$/ : pattern).test(value.account_number)) return { ok: false, error: 'number' }
  if (country && !bankCode) {
    for (const f of format.extra) {
      const v = code(p[f.key], 34)
      if (!v) {
        if (f.required) return { ok: false, error: f.key }
        continue
      }
      const clean = f.key === 'sort_code' || f.key === 'routing_number' ? v.replace(/-/g, '') : v
      if (!f.pattern.test(clean)) return { ok: false, error: f.key }
      value[f.key] = clean
    }
  }
  return { ok: true, value }
}
