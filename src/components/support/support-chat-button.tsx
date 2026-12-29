'use client'

import { MessageCircle, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'

import { useAssistant } from '@/components/assistant/assistant-provider'
import { useAuth } from '@/hooks/use-auth'
import { isFeatureEnabled } from '@/lib/features/use-cases'
import { appVisitorId, PLATFORM_ORIGIN, platformFrameUrl } from '@/lib/platform-forms'
import { supportInfo } from '@/lib/support/session'
import { cn } from '@/lib/utils'
import { PlatformFrame } from './platform-frame'
import { besideLauncher } from './position'

/** Chat with OgaDesk support, next to the assistant's button and moving with it. */
export function SupportChatButton() {
  const t = useTranslations('SupportChat')
  const { user, profile, useCases } = useAuth()
  const assistant = useAssistant()
  const [open, setOpen] = useState(false)
  // Set on first open and then kept, so closing the panel does not lose a half-typed message.
  const [src, setSrc] = useState<string | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)

  const tell = (isOpen: boolean) => frame.current?.contentWindow?.postMessage({ source: 'ogadesk-host', type: isOpen ? 'open' : 'close' }, PLATFORM_ORIGIN)

  useEffect(() => {
    tell(open)
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // A staff support session must not write as the customer.
  if (!user || supportInfo(user) || !isFeatureEnabled('action.supportChat', useCases)) return null

  const toggle = () => {
    if (!src) setSrc(platformFrameUrl('supportChat', { name: profile?.full_name, email: profile?.email, phone: profile?.phone, visitorId: appVisitorId(localStorage, user.id) }))
    setOpen((o) => !o)
  }
  const at = assistant?.launcherAt ?? null
  const hasLauncher = assistant?.launcherShown ?? false

  return (
    <>
      <button
        type="button" onClick={toggle} aria-label={t('open')} title={t('open')} aria-expanded={open}
        style={hasLauncher && at ? { ...besideLauncher(at), right: 'auto', bottom: 'auto' } : undefined}
        className={cn(
          'bg-primary text-primary-foreground ring-background fixed z-40 flex size-12 items-center justify-center rounded-full shadow-lg ring-2 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/50',
          !(hasLauncher && at) && (hasLauncher ? 'right-[4.75rem] bottom-5 max-lg:bottom-20' : 'right-5 bottom-5 max-lg:bottom-20'),
        )}
      >
        <MessageCircle className="size-6" />
      </button>
      {src && (
        <div
          role="dialog" aria-label={t('title')}
          className={cn('bg-background fixed z-50 overflow-hidden border shadow-2xl max-sm:inset-x-0 max-sm:bottom-0 max-sm:rounded-t-2xl sm:right-5 sm:bottom-20 sm:w-[360px] sm:rounded-2xl', !open && 'hidden')}
        >
          <button type="button" onClick={() => setOpen(false)} aria-label={t('close')} className="absolute top-2 right-2 z-10 rounded-md p-1 text-white hover:bg-black/20">
            <X className="size-5" />
          </button>
          <PlatformFrame src={src} title={t('title')} frameRef={frame} onLoad={() => tell(open)} />
        </div>
      )}
    </>
  )
}
