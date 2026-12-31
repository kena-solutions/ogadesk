import { describe, expect, it } from 'vitest'

import { allowedOnCustomerHost, customerHost, isRootDomain, ownHostname, registeredDomain, relativeName, formPath, suggestPath } from './names'

describe('customerHost', () => {
  it('leaves our own hostnames alone', () => {
    for (const h of ['ogadesk.com', 'www.ogadesk.com', 'localhost:3000', 'ogadesk.dataslid.com.ng', 'x.workers.dev', 'OGADESK.COM.', null]) expect(customerHost(h)).toBeNull()
    expect(customerHost('demo.example.org', 'https://demo.example.org')).toBeNull()
  })
  it('treats anything else as a customer', () => {
    expect(customerHost('Forms.Acme.com:443', 'https://ogadesk.com')).toBe('forms.acme.com')
    expect(customerHost('acme.ogadesk.com')).toBe('acme.ogadesk.com')
  })
})

describe('allowedOnCustomerHost', () => {
  it('serves public forms only', () => {
    for (const p of ['/embed.js', '/f/abc', '/embed/f/abc', '/embed/chat/abc', '/api/public/forms/abc', '/_next/data/x']) expect(allowedOnCustomerHost(p)).toBe(true)
    for (const p of ['/', '/login', '/signup', '/dashboard', '/settings', '/api/account/domains', '/api/v1/contacts', '/api/whatsapp/webhook', '/f', '/embedded', '/domain-home', '/fr']) expect(allowedOnCustomerHost(p)).toBe(false)
  })
})

describe('own hostnames', () => {
  it('reads what people type', () => {
    expect(ownHostname(' https://Forms.Acme.com/contact ')).toBe('forms.acme.com')
    expect(ownHostname('acme.com.ng')).toBe('acme.com.ng')
    expect(ownHostname('münchen.de')).toBe('xn--mnchen-3ya.de')
  })
  it('refuses ours, suffixes, addresses and junk', () => {
    for (const bad of ['', 'acme', 'ogadesk.com', 'x.ogadesk.com', 'com.ng', 'co.uk', '192.168.0.1', 'a b.com', 'me@acme.com', '*.acme.com', 'x.localhost', 'acme_x.com']) expect(ownHostname(bad), bad).toBeNull()
  })
  it('names records the way providers ask for them', () => {
    expect(registeredDomain('forms.acme.com.ng')).toBe('acme.com.ng')
    expect(relativeName('_ogadesk.forms.acme.com', 'forms.acme.com')).toBe('_ogadesk.forms')
    expect(relativeName('forms.acme.com.ng', 'forms.acme.com.ng')).toBe('forms')
    expect(relativeName('_ogadesk.acme.com', 'acme.com')).toBe('_ogadesk')
    expect(relativeName('acme.com', 'acme.com')).toBe('@')
  })
  it('tells roots from subdomains', () => {
    expect(isRootDomain('acme.com')).toBe(true)
    expect(isRootDomain('acme.co.ke')).toBe(true)
    expect(isRootDomain('forms.acme.com')).toBe(false)
    expect(isRootDomain('forms.acme.com.ng')).toBe(false)
  })
})

describe('form paths', () => {
  it('tidies what was typed', () => {
    expect(formPath('')).toBe('/')
    expect(formPath(' Contact Us/ ')).toBe('/contact-us')
    expect(formPath('/a//b')).toBe('/a/b')
    for (const bad of ['/f/x', '/embed', '/api/x', '/a.b', '/é']) expect(formPath(bad), bad).toBeNull()
    expect(formPath('/f/Ab1', 'Ab1')).toBe('/f/Ab1')
  })

  it('suggests "/" first, then the form name', () => {
    expect(suggestPath([], 'Kena Contact form')).toBe('/')
    expect(suggestPath(['/'], 'Kena Contact form')).toBe('/kena-contact-form')
    expect(suggestPath(['/', '/kena-contact-form'], 'Kena Contact form')).toBe('/kena-contact-form-2')
    expect(suggestPath(['/'], 'Api')).toBe('/form')
    expect(suggestPath(['/'], '!!!')).toBe('/form')
  })
})
