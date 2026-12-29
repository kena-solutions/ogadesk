'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'

import { PLATFORM_ORIGIN } from '@/lib/platform-forms'

/** One of our own forms or the chat in an iframe, as tall as it asks to be (the same messages embed.js listens for). */
export function PlatformFrame({ src, title, frameRef, onLoad }: { src: string; title: string; frameRef?: RefObject<HTMLIFrameElement | null>; onLoad?: () => void }) {
  const local = useRef<HTMLIFrameElement | null>(null)
  const own = frameRef ?? local
  const [height, setHeight] = useState(420)

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { source?: string; type?: string; height?: number } | null
      if (e.origin !== PLATFORM_ORIGIN || e.source !== own.current?.contentWindow || d?.source !== 'ogadesk') return
      if (d.type === 'resize' && d.height) setHeight(d.height)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [own])

  return <iframe ref={own} src={src} title={title} onLoad={onLoad} className="block w-full border-0" style={{ height, maxHeight: 'calc(85vh - 3rem)' }} />
}
