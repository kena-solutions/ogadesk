import { describe, expect, it } from 'vitest'

import { cleanDomain } from './domains'
import { dnsRecords, postshibaClient, PostShibaError } from './postshiba'

describe('cleanDomain', () => {
  it('reduces what people paste to a hostname', () => {
    expect(cleanDomain(' https://Mail.Example.com/path ')).toBe('mail.example.com')
    expect(cleanDomain('hello@example.co.uk')).toBe('example.co.uk')
  })

  it('refuses junk and our own domains', () => {
    for (const bad of ['', 'example', 'exa mple.com', '10.0.0.1', 5]) expect(() => cleanDomain(bad)).toThrow('invalid')
    expect(() => cleanDomain('mail.ogadesk.com')).toThrow('reserved')
    expect(cleanDomain('notogadesk.com')).toBe('notogadesk.com')
  })
})

describe('dnsRecords', () => {
  const base = { id: 'd', name: 'x.com', dkim_cname_host: 'ps1._domainkey.x.com', dkim_cname_target: 't.example', return_path_host: 'rp.x.com', return_path_target: 'rp.example', dmarc_host: '_dmarc.x.com', dmarc_record: 'v=DMARC1; p=none;' }

  it('lists DKIM, return path and DMARC', () => {
    expect(dnsRecords(base).map((r) => r.type)).toEqual(['CNAME', 'CNAME', 'TXT'])
  })

  it('publishes the key as TXT, not a CNAME, when DKIM is manual', () => {
    expect(dnsRecords({ ...base, dkim_manual: true, dkim_txt: 'v=DKIM1' })[0]).toEqual({ type: 'TXT', name: 'ps1._domainkey.x.com', value: 'v=DKIM1' })
  })
})

describe('postshibaClient', () => {
  it('sends the key and ties the domain to the tenant', async () => {
    const calls: [string, RequestInit][] = []
    const client = postshibaClient('k', 'team', (async (url: string, init: RequestInit) => {
      calls.push([url, init])
      return new Response(JSON.stringify({ id: 'd1' }))
    }) as typeof fetch)
    await client.createDomain('x.com', 'ten')
    expect(calls[0]![0]).toBe('https://app.postshiba.com/api/v1/teams/team/sending_domains')
    expect((calls[0]![1].headers as Record<string, string>).Authorization).toBe('Bearer k')
    expect(JSON.parse(String(calls[0]![1].body))).toEqual({ sending_domain: { name: 'x.com', tenant_id: 'ten' } })
  })

  it('reports the status of a refusal', async () => {
    const client = postshibaClient('k', 'team', (async () => new Response('{"error":"taken"}', { status: 422 })) as typeof fetch)
    await expect(client.createDomain('x.com', 't')).rejects.toMatchObject(new PostShibaError('taken', 422, 'taken'))
  })
})
