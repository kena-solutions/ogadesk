'use client'

import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import { useAuth } from '@/hooks/use-auth'
import { isFeatureEnabled } from '@/lib/features/use-cases'
import { cn } from '@/lib/utils'
import { AssistantLauncher } from './assistant-launcher'
import type { AssistantLayout } from './assistant-chat'

const AssistantChat = dynamic(() => import('./assistant-chat').then((m) => m.AssistantChat), { ssr: false })

interface AssistantContext {
  name: string
  open: boolean
  /** Open the assistant (optionally sending a first message). */
  openAssistant: (prompt?: string) => void
  closeAssistant: () => void
  /** Whether the floating button is on screen, and where it was dragged to. */
  launcherShown: boolean
  launcherAt: { left: number; top: number } | null
}

const Ctx = createContext<AssistantContext | null>(null)
export function useAssistant(): AssistantContext | null { return useContext(Ctx) }

const LAYOUT_KEY = 'assistant.layout'

/**
 * Mounts the assistant for the signed-in app: a floating avatar button, Ctrl/Cmd+J, and a side drawer that can expand
 * into a large modal. `name` is the admin-set assistant name (resolved on the server, cached), so there is no loading flash.
 */
export function AssistantProvider({ name, children }: { name: string; children: ReactNode }) {
  const t = useTranslations('Assistant')
  const { useCases } = useAuth()
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [layout, setLayout] = useState<Exclude<AssistantLayout, 'page'>>(() => {
    try { return typeof window !== 'undefined' && localStorage.getItem(LAYOUT_KEY) === 'modal' ? 'modal' : 'drawer' } catch { return 'drawer' }
  })
  const [prompt, setPrompt] = useState<string | null>(null)
  const enabled = isFeatureEnabled('action.aiAssistant', useCases)
  const onAssistantPage = pathname === '/ai'

  const setLayoutPersist = (l: 'drawer' | 'modal') => { setLayout(l); try { localStorage.setItem(LAYOUT_KEY, l) } catch { /* ignore */ } }

  const openAssistant = useCallback((p?: string) => { setPrompt(p ?? null); setOpen(true) }, [])
  const closeAssistant = useCallback(() => { setOpen(false); setPrompt(null) }, [])

  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') { e.preventDefault(); setOpen((o) => !o) }
      else if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])

  const [launcherAt, setLauncherAt] = useState<{ left: number; top: number } | null>(null)
  const launcherShown = enabled && !onAssistantPage && !open
  const value = useMemo(() => ({ name, open, openAssistant, closeAssistant, launcherShown, launcherAt }), [name, open, openAssistant, closeAssistant, launcherShown, launcherAt])
  const showOverlay = enabled && open && !onAssistantPage

  return (
    <Ctx.Provider value={value}>
      {children}
      {launcherShown && (
        <AssistantLauncher onPlace={setLauncherAt} label={t('openAssistant', { name })} hint={`Ctrl/⌘ J · ${t('dragHint')}`} onOpen={() => openAssistant()} />
      )}
      {showOverlay && (
        <>
          {layout === 'modal' && <div className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[1px]" onClick={closeAssistant} aria-hidden />}
          <div
            role="dialog" aria-label={t('title')}
            className={cn(
              'fixed z-[61] overflow-hidden border bg-background shadow-2xl',
              layout === 'drawer' ? 'inset-y-0 right-0 w-full max-w-[440px] border-y-0 border-r-0' : 'inset-3 rounded-2xl sm:inset-8 lg:inset-x-[8vw] lg:inset-y-8',
            )}
          >
            <AssistantChat layout={layout} name={name} onClose={closeAssistant} onToggleLayout={() => setLayoutPersist(layout === 'modal' ? 'drawer' : 'modal')} initialPrompt={prompt} />
          </div>
        </>
      )}
    </Ctx.Provider>
  )
}
