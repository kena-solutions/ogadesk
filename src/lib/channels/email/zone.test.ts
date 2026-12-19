import { describe, expect, it } from 'vitest'

import { baseDomain, dnsHost, lookupZone, shortName, zoneFile } from './zone'

describe('zoneFile', () => {
  it('writes full names, dotted targets and quoted TXT', () => {
    const out = zoneFile(
      [
        { type: 'CNAME', name: 'ps._domainkey.mail.example.com', value: 'dkim.host.net' },
        { type: 'TXT', name: '_dmarc', value: 'v=DMARC1; p=none;' },
      ],
      'example.com',
    )
    expect(out).toContain('ps._domainkey.mail.example.com. 3600 IN CNAME dkim.host.net. ; cf_tags=cf-proxied:false')
    expect(out).toContain('_dmarc.example.com. 3600 IN TXT "v=DMARC1; p=none;"')
  })

  it('splits a long key into 255-character strings', () => {
    const line = zoneFile([{ type: 'TXT', name: 'k.example.com', value: 'a'.repeat(400) }], 'example.com')
    expect(line).toContain(`"${'a'.repeat(255)}" "${'a'.repeat(145)}"`)
  })
})

describe('what to type in the Name box', () => {
  it('drops the domain, including two-part endings', () => {
    expect(shortName('ps1._domainkey.tradersense.ng', 'tradersense.ng')).toBe('ps1._domainkey')
    expect(shortName('rp.mail.example.com', 'example.com')).toBe('rp.mail')
    expect(shortName('example.com', 'example.com')).toBe('@')
    expect(baseDomain('mail.shop.com.ng')).toBe('shop.com.ng')
    expect(baseDomain('mail.tradersense.ng')).toBe('tradersense.ng')
  })
})

describe('DNS host', () => {
  it('recognises a host from its nameservers', () => {
    expect(dnsHost(['ada.ns.cloudflare.com.'], 'example.com')?.name).toBe('Cloudflare')
    expect(dnsHost(['ns-12.awsdns-01.org.'], 'example.com')?.name).toBe('AWS Route 53')
    expect(dnsHost(['ns1.unknown.net'], 'example.com')).toBeNull()
  })

  it('walks up to the zone that has nameservers', async () => {
    const asked: string[] = []
    const found = await lookupZone('mail.example.com', (async (url: string) => {
      asked.push(new URL(url).searchParams.get('name')!)
      return Response.json(url.includes('name=example.com') ? { Answer: [{ type: 2, data: 'ns45.domaincontrol.com.' }] } : {})
    }) as typeof fetch)
    expect(asked).toEqual(['mail.example.com', 'example.com'])
    expect(found).toMatchObject({ zone: 'example.com', host: { name: 'GoDaddy' } })
  })
})
