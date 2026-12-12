// Contacts as a vCard (.vcf) file, version 3.0: opens in Apple Contacts, Android, Outlook and imports into Google Contacts.

export interface VcfContact {
  id: string
  phone: string
  name?: string | null
  email?: string | null
  company?: string | null
}

/** Escape text values per RFC 2426 (backslash, comma, semicolon, newline). */
const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\;')

/** Fold a line at 75 octets (counted in UTF-8, never splitting a character); continuation lines start with a space. */
export function foldLine(line: string): string {
  const enc = new TextEncoder()
  if (enc.encode(line).length <= 75) return line
  const out: string[] = []
  let cur = ''
  let size = 0
  let limit = 75
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (size + n > limit) {
      out.push(cur)
      cur = ' '
      size = 1
      limit = 75
    }
    cur += ch
    size += n
  }
  out.push(cur)
  return out.join('\r\n')
}

export function buildVcf(contacts: VcfContact[], tagNamesByContact: Record<string, string[]> = {}): string {
  const cards = contacts.map((c) => {
    const name = (c.name ?? '').trim()
    const parts = name.split(/\s+/).filter(Boolean)
    const family = parts.length > 1 ? parts[parts.length - 1]! : ''
    const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] ?? ''
    const tags = tagNamesByContact[c.id] ?? []
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${esc(name || c.phone)}`,
      `N:${esc(family)};${esc(given)};;;`,
      c.phone ? `TEL;TYPE=CELL:${c.phone.startsWith('+') ? c.phone : `+${c.phone.replace(/\D/g, '')}`}` : null,
      c.email ? `EMAIL;TYPE=INTERNET:${esc(c.email)}` : null,
      c.company ? `ORG:${esc(c.company)}` : null,
      tags.length ? `CATEGORIES:${tags.map(esc).join(',')}` : null,
      'END:VCARD',
    ]
    return lines.filter((l): l is string => !!l).map(foldLine).join('\r\n')
  })
  return cards.join('\r\n') + '\r\n'
}
