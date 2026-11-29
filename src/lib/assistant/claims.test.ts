import { describe, expect, it, vi } from 'vitest'

import { claimsAction, COULD_NOT_START, settleReply } from './claims'

describe('claimsAction', () => {
  it('catches the replies from the incident', () => {
    for (const t of [
      'Publishing **Contact form** (`4afea1ec0c018184`) is waiting on your **Approve**.',
      'Publish request sent for **Contact form** (565380b6) — waiting on your **Approve**.',
      "I can't approve on your behalf — the approve button is on your screen.",
      '(waiting for approval: Update form status)',
      'Done: the form has been published.',
      "I've sent the invitation to sam@acme.com.",
    ]) expect(claimsAction(t), t).toBe(true)
  })

  it('leaves normal answers alone', () => {
    for (const t of [
      'I can create a lead capture form with name, email and phone. Want me to?',
      'You have 3 contact forms. Which one should I publish?',
      'Once you press approve it goes live.'.replace('press approve', 'confirm'),
      'Your Starter plan allows 10 forms; archive one to make room.',
      'Here is what a broadcast needs: an approved template and a segment.',
    ]) expect(claimsAction(t), t).toBe(false)
  })
})

describe('settleReply', () => {
  const claim = { text: 'Publish request sent — waiting on your **Approve**.', toolsRan: 0, approvals: 0 }

  it('passes a normal reply straight through', async () => {
    const retry = vi.fn()
    expect(await settleReply({ text: 'Sure, which form?', toolsRan: 0, approvals: 0 }, retry)).toEqual({ text: 'Sure, which form?', retried: false, fabricated: false })
    expect(retry).not.toHaveBeenCalled()
  })

  it('believes a claim when a tool ran or an approval card was shown', async () => {
    const retry = vi.fn()
    expect((await settleReply({ ...claim, toolsRan: 1 }, retry)).fabricated).toBe(false)
    expect((await settleReply({ ...claim, approvals: 1 }, retry)).retried).toBe(false)
    expect(retry).not.toHaveBeenCalled()
  })

  it('retries once and uses the second reply when it is honest or backed by a tool', async () => {
    const retry = vi.fn().mockResolvedValue({ text: 'Which form do you mean?', toolsRan: 0, approvals: 0 })
    expect(await settleReply(claim, retry)).toEqual({ text: 'Which form do you mean?', retried: true, fabricated: false })
    const retry2 = vi.fn().mockResolvedValue({ text: 'Waiting on your **Approve**.', toolsRan: 1, approvals: 1 })
    expect((await settleReply(claim, retry2)).fabricated).toBe(false)
    expect(retry2).toHaveBeenCalledTimes(1)
  })

  it('falls back to an honest message when it claims again without doing anything', async () => {
    const retry = vi.fn().mockResolvedValue(claim)
    expect(await settleReply(claim, retry)).toEqual({ text: COULD_NOT_START, retried: true, fabricated: true })
    expect(retry).toHaveBeenCalledTimes(1)
  })
})
