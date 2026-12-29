/**
 * Calls `seen` once, when any part of `el` is first on screen. Inside an iframe this is the screen of the page
 * that embeds it, so a form loaded ahead of time is not counted until the visitor reaches it.
 */
export function onFirstSeen(el: Element, seen: () => void, Observer: typeof IntersectionObserver | undefined = globalThis.IntersectionObserver): () => void {
  if (!Observer) {
    seen()
    return () => {}
  }
  const observer = new Observer((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return
    observer.disconnect()
    seen()
  })
  observer.observe(el)
  return () => observer.disconnect()
}
