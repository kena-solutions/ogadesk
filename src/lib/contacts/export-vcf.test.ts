import { describe, expect, it } from 'vitest'

import { buildVcf, foldLine } from './export-vcf'

describe('buildVcf', () => {
  it('writes one card with name, phone, email, company and tags', () => {
    const v = buildVcf([{ id: '1', phone: '2348012345678', name: 'Ada Lovelace', email: 'ada@x.com', company: 'Acme, Inc' }], { '1': ['vip', 'lead'] })
    expect(v).toContain('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada Lovelace\r\nN:Lovelace;Ada;;;')
    expect(v).toContain('TEL;TYPE=CELL:+2348012345678')
    expect(v).toContain('EMAIL;TYPE=INTERNET:ada@x.com')
    expect(v).toContain('ORG:Acme\\, Inc')
    expect(v).toContain('CATEGORIES:vip,lead')
    expect(v.endsWith('END:VCARD\r\n')).toBe(true)
  })
  it('falls back to the phone as the name and skips empty fields', () => {
    const v = buildVcf([{ id: '1', phone: '2348012345678', name: null }])
    expect(v).toContain('FN:2348012345678')
    expect(v).not.toContain('EMAIL')
    expect(v).not.toContain('ORG')
  })
  it('keeps several cards and escapes newlines and semicolons', () => {
    const v = buildVcf([
      { id: '1', phone: '1', name: 'A;B' },
      { id: '2', phone: '2', name: 'C\nD' },
    ])
    expect(v.match(/BEGIN:VCARD/g)).toHaveLength(2)
    expect(v).toContain('FN:A\;B')
    expect(v).toContain('FN:C\\nD')
  })
})

describe('foldLine', () => {
  it('folds long lines at 75 octets without splitting characters', () => {
    const line = 'NOTE:' + 'é'.repeat(80)
    const folded = foldLine(line)
    for (const part of folded.split('\r\n')) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75)
    expect(folded.split('\r\n').map((p, i) => (i ? p.slice(1) : p)).join('')).toBe(line)
  })
})
