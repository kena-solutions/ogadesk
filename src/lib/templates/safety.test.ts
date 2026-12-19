import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { checkTemplate, parseVerdict, ruleCheck, type Check } from './safety'

const db = {} as SupabaseClient
const says = (check: Check) => vi.fn(async () => check)

describe('ruleCheck', () => {
  it('blocks a request for a secret', () => {
    expect(ruleCheck('Action needed', 'Reply with your OTP to continue.').verdict).toBe('blocked')
    expect(ruleCheck('Hi', 'Please send us your card details today').verdict).toBe('blocked')
  })

  it('does not block a warning or an ordinary message', () => {
    expect(ruleCheck('Stay safe', 'We will never ask you to share your password.').verdict).toBe('ready')
    expect(ruleCheck('Your order', 'Hello {{name}}, your order has shipped.').verdict).toBe('ready')
    expect(ruleCheck('Your code', 'Your OTP is {{code}}.').verdict).toBe('ready')
  })

  it('sends doubtful content to a person', () => {
    for (const body of ['Confirm your account details here', 'See https://bit.ly/abc', 'http://10.0.0.1/login', 'Your account will be suspended', 'You have won!']) {
      expect(ruleCheck('x', body).verdict, body).toBe('review')
    }
  })
})

describe('checkTemplate', () => {
  it('takes the worse verdict', async () => {
    expect((await checkTemplate(db, 'a', 'Hi', 'Thanks', says({ verdict: 'blocked', issues: ['scam'] }))).verdict).toBe('blocked')
    expect((await checkTemplate(db, 'a', 'Hi', 'See https://bit.ly/x', says({ verdict: 'ready', issues: [] }))).verdict).toBe('review')
  })

  it('does not ask the AI about what the rules already block', async () => {
    const ai = says({ verdict: 'ready', issues: [] })
    await checkTemplate(db, 'a', 'x', 'Reply with your password', ai)
    expect(ai).not.toHaveBeenCalled()
  })
})

describe('parseVerdict', () => {
  it('reads the answer and refuses anything else', () => {
    expect(parseVerdict('```json\n{"verdict":"review","reasons":["odd link"]}\n```')).toEqual({ verdict: 'review', issues: ['odd link'] })
    expect(parseVerdict('looks fine to me')).toBeNull()
    expect(parseVerdict('{"verdict":"ok"}')).toBeNull()
  })
})
