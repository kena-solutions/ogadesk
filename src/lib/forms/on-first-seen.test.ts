import { describe, expect, it, vi } from 'vitest'

import { onFirstSeen } from './on-first-seen'

function fakeObserver() {
  let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
  const disconnect = vi.fn()
  const Observer = vi.fn(function (cb: typeof report) {
    report = cb
    return { observe: vi.fn(), disconnect }
  }) as unknown as typeof IntersectionObserver
  return { Observer, disconnect, report: (isIntersecting: boolean) => report([{ isIntersecting }]) }
}

describe('onFirstSeen', () => {
  it('waits until the element is on screen, then stops watching', () => {
    const o = fakeObserver()
    const seen = vi.fn()
    onFirstSeen({} as Element, seen, o.Observer)
    o.report(false)
    expect(seen).not.toHaveBeenCalled()
    o.report(true)
    expect(seen).toHaveBeenCalledTimes(1)
    expect(o.disconnect).toHaveBeenCalled()
  })

  it('counts at once where the browser cannot tell', () => {
    const seen = vi.fn()
    onFirstSeen({} as Element, seen, undefined)
    expect(seen).toHaveBeenCalledTimes(1)
  })
})
