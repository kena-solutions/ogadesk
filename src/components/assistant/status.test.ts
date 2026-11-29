import { describe, expect, it } from 'vitest'

import { hasStatus, summarize } from './status'
import type { UiPart } from './use-assistant-chat'

const tool = (state: 'running' | 'done' | 'failed', verified?: boolean | null): UiPart => ({ type: 'tool', name: 'x', label: 'x', state, summary: '', link: null, verified })
const approval = (state: 'pending' | 'running' | 'done' | 'failed' | 'cancelled', verified?: boolean | null): UiPart => ({ type: 'approval', id: 'a', tool: 't', summary: 's', state, verified })

describe('summarize', () => {
  it('counts what really happened, and which of it was verified', () => {
    const c = summarize([tool('done', true), tool('done', null), tool('failed'), approval('pending'), approval('done', true), approval('failed'), { type: 'text', text: 'hi' }])
    expect(c).toEqual({ done: 3, waiting: 1, failed: 2, verified: 2 })
  })

  it('treats a running step as neither done nor failed yet, and a cancelled approval as nothing', () => {
    expect(summarize([tool('running'), approval('cancelled')])).toEqual({ done: 0, waiting: 0, failed: 0, verified: 0 })
    expect(summarize([approval('running')]).waiting).toBe(1)
  })

  it('a plain answer has no status line', () => {
    expect(hasStatus(summarize([{ type: 'text', text: 'Sure.' }]))).toBe(false)
    expect(hasStatus(summarize([tool('done')]))).toBe(true)
  })
})
