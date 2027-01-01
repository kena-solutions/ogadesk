'use client'

// "Ask AI": written advice on the ticked campaigns, or on the one being looked at. Admins only; it spends AI credits.

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Loader2, Sparkles } from 'lucide-react'

import { api } from '@/components/settings/integrations-panel'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/hooks/use-auth'
import { useFeatureGate } from '@/hooks/use-feature-gate'
import type { AdsRange } from '@/lib/ads/queries'

/** The route takes no more than this in one go (MAX_ADVISED in lib/ads/advice). */
const MOST = 20

export function useCanAskAi(): boolean {
  const { canEditSettings } = useAuth()
  const gate = useFeatureGate()
  return canEditSettings && gate('action.adsAi')
}

export function AskAi({ ids, range }: { ids: string[]; range: AdsRange }) {
  const t = useTranslations('Ads.advice')
  const locale = useLocale()
  const can = useCanAskAi()
  const [open, setOpen] = useState(false)
  const [answer, setAnswer] = useState<{ text?: string; error?: string } | null>(null) // null while it is being written
  if (!can || ids.length === 0) return null

  const ask = async () => {
    setOpen(true)
    setAnswer(null)
    try {
      const { text } = await api<{ text: string }>('/api/ads/campaigns/advice', { method: 'POST', body: JSON.stringify({ ids: ids.slice(0, MOST), range, locale }) })
      setAnswer({ text })
    } catch (e) {
      setAnswer({ error: e instanceof Error ? e.message : t('failed') })
    }
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => void ask()}>
        <Sparkles className="size-4" />
        {t('button')}
      </Button>
      {open ? (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>{t('title')}</DialogTitle>
              <DialogDescription>{ids.length > MOST ? t('onlyFirst', { count: MOST }) : t('note')}</DialogDescription>
            </DialogHeader>
            {answer === null ? (
              <p className="text-muted-foreground flex items-center gap-2 py-6 text-sm" aria-busy="true">
                <Loader2 className="size-4 animate-spin" />
                {t('thinking')}
              </p>
            ) : answer.error ? (
              <p className="text-destructive text-sm">{answer.error}</p>
            ) : (
              <div className="max-h-[60vh] overflow-y-auto text-sm whitespace-pre-wrap">{answer.text}</div>
            )}
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  )
}
