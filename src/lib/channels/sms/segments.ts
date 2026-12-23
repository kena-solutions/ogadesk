// How many SMS parts a message costs. A message in the basic GSM alphabet fits 160 characters in one
// part (153 per part once it needs several); anything outside it (most emoji, many accents, Arabic,
// Korean, Hindi...) switches the whole message to Unicode: 70 in one part, 67 per part when split.
// Some GSM characters (€ [ ] { } \ ^ ~ | and form feed) take two places.

// Basic GSM 03.38 characters, one place each.
const BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ\u001bÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
const EXTENDED = '\f^{}\\[~]|€'

const basic = new Set(BASIC)
const extended = new Set(EXTENDED)

export interface SmsLength {
  encoding: 'gsm' | 'unicode'
  /** Characters as the network counts them (extension characters count twice, an emoji counts as two in Unicode). */
  length: number
  parts: number
  /** Characters left in the current part. */
  remaining: number
  perPart: number
}

export function smsLength(text: string): SmsLength {
  let gsm = 0
  let isGsm = true
  for (const ch of text) {
    if (basic.has(ch)) gsm += 1
    else if (extended.has(ch)) gsm += 2
    else {
      isGsm = false
      break
    }
  }
  if (isGsm) {
    const single = gsm <= 160
    const perPart = single ? 160 : 153
    const parts = gsm === 0 ? 0 : single ? 1 : Math.ceil(gsm / 153)
    return { encoding: 'gsm', length: gsm, parts, remaining: parts === 0 ? 160 : parts * perPart - gsm, perPart }
  }
  // Unicode counts UTF-16 units: an emoji outside the basic plane is two.
  const units = text.length
  const single = units <= 70
  const perPart = single ? 70 : 67
  const parts = Math.ceil(units / perPart)
  return { encoding: 'unicode', length: units, parts, remaining: parts * perPart - units, perPart }
}
