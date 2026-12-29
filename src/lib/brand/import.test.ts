import { describe, expect, it, vi } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'

import { importBrand, publicGet, websiteUrl, type Getter } from './import'

const db = {} as SupabaseClient
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
const enc = (s: string) => new TextEncoder().encode(s)
const html = '<title>Acme | x</title><img class="logo" src="/missing.png"><img class="logo2 logo" src="/logo.png"><link rel="stylesheet" href="/s.css"><a href="https://instagram.com/acme">i</a>'

describe('websiteUrl', () => {
  it('adds https, upgrades http, and refuses odd input', () => {
    expect(websiteUrl('acme.example')).toBe('https://acme.example/')
    expect(websiteUrl('http://acme.example/x#y')).toBe('https://acme.example/x')
    expect(websiteUrl('ftp://acme.example')).toBeNull()
    expect(websiteUrl('https://user:pw@acme.example')).toBeNull()
    expect(websiteUrl('localhost')).toBeNull()
    expect(websiteUrl('')).toBeNull()
    expect(websiteUrl(5)).toBeNull()
  })
})

describe('importBrand', () => {
  it('reads the brand, skips a logo that is not a picture, and stores the next one in our storage', async () => {
    const get: Getter = vi.fn(async (url) => {
      if (url.endsWith('/s.css')) return { url, contentType: 'text/css', bytes: enc('a{color:#d9480f}') }
      if (url.endsWith('/missing.png')) return { url, contentType: 'text/html', bytes: enc('<html>not found</html>') }
      if (url.endsWith('/logo.png')) return { url, contentType: 'image/png', bytes: PNG }
      return { url, contentType: 'text/html', bytes: enc(html) }
    })
    const upload = vi.fn(async () => 'https://storage.test/template-images/a/logo.png')
    const brand = await importBrand(db, 'a', 'acme.example', { get, upload })
    expect(brand.logoUrl).toBe('https://storage.test/template-images/a/logo.png')
    expect(upload).toHaveBeenCalledTimes(1)
    expect(brand.name).toBe('Acme')
    expect(brand.colors[0]).toBe('#d9480f')
    expect(brand.social).toEqual([{ network: 'instagram', url: 'https://instagram.com/acme' }])
    expect(brand.website).toBe('https://acme.example/')
  })
  it('refuses an address that is not a website', async () => {
    await expect(importBrand(db, 'a', 'not a url')).rejects.toMatchObject({ code: 'invalid' })
  })
  it('still gives colours and links when no logo can be fetched', async () => {
    const get: Getter = async (url) => (url.endsWith('.png') ? Promise.reject(new Error('x')) : { url, contentType: 'text/html', bytes: enc(html) })
    const brand = await importBrand(db, 'a', 'https://acme.example/', { get, upload: vi.fn() })
    expect(brand.logoUrl).toBe('')
    expect(brand.name).toBe('Acme')
  })
})

describe('publicGet', () => {
  const res = (status: number, headers: Record<string, string> = {}, body = 'ok') => new Response(status >= 300 && status < 400 ? null : body, { status, headers })
  it('refuses a private host, plain http, and credentials', async () => {
    const get = publicGet(async (u) => !u.includes('10.0.0.1'), vi.fn())
    await expect(get('https://10.0.0.1/', 100)).rejects.toMatchObject({ code: 'blocked' })
    await expect(get('http://acme.example/', 100)).rejects.toMatchObject({ code: 'blocked' })
    await expect(get('https://u:p@acme.example/', 100)).rejects.toMatchObject({ code: 'blocked' })
  })
  it('follows a redirect but checks the new address too', async () => {
    const f = vi.fn().mockResolvedValueOnce(res(302, { location: 'https://10.0.0.1/admin' }))
    await expect(publicGet(async (u) => !u.includes('10.0.0.1'), f)('https://acme.example/', 100)).rejects.toMatchObject({ code: 'blocked' })
    const g = vi.fn().mockResolvedValueOnce(res(301, { location: '/home' })).mockResolvedValueOnce(res(200))
    const out = await publicGet(async () => true, g)('https://acme.example/', 100)
    expect(out.url).toBe('https://acme.example/home')
  })
  it('stops at the size cap and on too many redirects', async () => {
    await expect(publicGet(async () => true, vi.fn().mockResolvedValue(res(200, {}, 'x'.repeat(50))))('https://acme.example/', 10)).rejects.toMatchObject({ code: 'too_large' })
    await expect(publicGet(async () => true, vi.fn().mockImplementation(async () => res(302, { location: '/again' })))('https://acme.example/', 10)).rejects.toMatchObject({ code: 'unreachable' })
  })
})
