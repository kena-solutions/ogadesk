'use client'

import { useEffect, useRef, useState } from 'react'
import { preload } from 'react-dom'

import { EMBED_SRC } from '@/lib/platform-forms'

/**
 * One of our own forms, loaded as soon as the page opens so it is ready before the visitor scrolls to it,
 * with a placeholder until then. The same embed code our customers paste, asked not to wait.
 */
export function EagerForm({ formId }: { formId: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [loaded, setLoaded] = useState(false)
  preload(EMBED_SRC, { as: 'script' })

  useEffect(() => {
    const el = box.current
    if (!el) return
    // The script adds the iframe itself, so React has no onLoad for it. An iframe's load is only seen capturing.
    const onLoad = () => setLoaded(true)
    el.addEventListener('load', onLoad, true)
    // Once the script has run it also fills forms added later (coming back to this page).
    if (!document.querySelector(`script[src="${EMBED_SRC}"]`)) {
      const script = document.createElement('script')
      script.src = EMBED_SRC
      script.async = true
      document.body.appendChild(script)
    }
    return () => el.removeEventListener('load', onLoad, true)
  }, [])

  return (
    <div className="relative min-h-[420px]">
      {!loaded && (
        <div aria-hidden className="absolute inset-0 animate-pulse space-y-4 p-4">
          {['w-1/2', 'w-full', 'w-full', 'w-full', 'w-1/3'].map((width, i) => (
            <div key={i} className={`h-10 rounded-lg bg-[light-dark(#e5e7eb,#1f2937)] ${width}`} />
          ))}
        </div>
      )}
      <div ref={box} className="relative" data-ogadesk-form={formId} data-loading="eager" />
    </div>
  )
}
