import { describe, expect, it, vi } from 'vitest'

import { checkAddresses, domainTakesMail, isRoleAddress, writtenProblem } from './address-check'

const dns = (answers: Record<string, unknown>) =>
  vi.fn(async (url: string | URL | Request) => {
    const u = new URL(String(url))
    return Response.json(answers[`${u.searchParams.get('name')} ${u.searchParams.get('type')}`] ?? { Status: 0 })
  }) as unknown as typeof fetch

const mx = (data: string) => ({ Status: 0, Answer: [{ type: 15, data }] })

describe('writtenProblem', () => {
  it('finds bad formats, typos and throwaway addresses', () => {
    expect(['a@b', 'a b@x.com', 'a..b@x.com', 'a@@x.com', ''].map(writtenProblem)).toEqual(['format', 'format', 'format', 'format', 'format'])
    expect(writtenProblem('Ada@Gmial.com')).toBe('typo')
    expect(writtenProblem('x@mailinator.com')).toBe('disposable')
    expect(['x@yopmail.con', 'x@mailinatr.com', 'x@eu.mailinator.com'].map(writtenProblem)).toEqual(['disposable', 'disposable', 'disposable'])
    expect(['a@mail.com', 'a@ymail.com', 'a@email.com', 'a@gmail.com', 'a@proton.me', 'a@mail.ru', 'a@mail.to'].map(writtenProblem).filter(Boolean)).toEqual([])
    expect(writtenProblem(" Ada.O'Neil+news@shop.com.ng ")).toBeNull()
    expect(isRoleAddress('Info@shop.com')).toBe(true)
    expect(isRoleAddress('ada@shop.com')).toBe(false)
  })
})

describe('domainTakesMail', () => {
  it('says no only when DNS is clear about it', async () => {
    expect(await domainTakesMail('a.com', dns({ 'a.com MX': mx('10 mail.a.com.') }))).toBe(true)
    expect(await domainTakesMail('a.com', dns({ 'a.com MX': { Status: 3 } }))).toBe(false)
    expect(await domainTakesMail('a.com', dns({ 'a.com MX': mx('0 .') }))).toBe(false)
    expect(await domainTakesMail('a.com', dns({}))).toBe(false) // no MX and no address
    expect(await domainTakesMail('a.com', dns({ 'a.com A': { Status: 0, Answer: [{ type: 1, data: '1.2.3.4' }] } }))).toBe(true)
    expect(await domainTakesMail('a.com', dns({ 'a.com MX': { Status: 2 } }))).toBe(true) // the DNS server failed
    expect(await domainTakesMail('a.com', vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch)).toBe(true)
  })
})

describe('checkAddresses', () => {
  it('asks once per domain and skips the big providers', async () => {
    const fetchImpl = dns({ 'dead.example MX': { Status: 3 } })
    const found = await checkAddresses(['a@dead.example', 'b@dead.example', 'c@gmail.com', 'bad'], fetchImpl)
    expect([...found]).toEqual([['bad', 'format'], ['a@dead.example', 'no_mail'], ['b@dead.example', 'no_mail']])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
