'use client'

import { usePathname } from 'next/navigation'
import { useEffect } from 'react'

import { EMBED_SRC, PLATFORM_FORMS, showsSiteChat } from '@/lib/platform-forms'

declare global {
  interface Window {
    ogadesk?: { hide?: () => void; show?: () => void }
    __ogadeskHidden?: boolean
  }
}

/** Our live chat bubble on the website, loaded with the same code our customers paste. It also draws inline forms. */
export function SiteChat() {
  const pathname = usePathname()
  useEffect(() => {
    const show = showsSiteChat(pathname)
    // Read by the script when it has not run yet; the calls below handle the bubble once it has.
    window.__ogadeskHidden = !show
    if (show) window.ogadesk?.show?.()
    else window.ogadesk?.hide?.()
    if (!show || document.querySelector('script[data-ogadesk-site]')) return
    const script = document.createElement('script')
    script.src = EMBED_SRC
    script.async = true
    script.setAttribute('data-widget', PLATFORM_FORMS.supportChat)
    script.setAttribute('data-ogadesk-site', '')
    document.body.appendChild(script)
  }, [pathname])
  return null
}
