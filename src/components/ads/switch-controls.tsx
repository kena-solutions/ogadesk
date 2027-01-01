'use client'

// Pause and Turn on for one or many campaigns, or one ad, behind a confirm dialog. Admins only.

import { useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2, Pause, Play } from 'lucide-react'

import { api } from '@/components/settings/integrations-panel'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/hooks/use-auth'
import { useFeatureGate } from '@/hooks/use-feature-gate'
import type { AdsConnectionState } from '@/lib/ads/queries'
import type { SwitchResult } from '@/lib/ads/switch-campaigns'
import type { CampaignStatus } from '@/lib/ads/types'

export interface SwitchItem {
  /** The campaign's row id (for an ad: the campaign it belongs to). */
  id: string
  name: string
  network: 'meta' | 'tiktok'
  switchedOn: boolean
  status: CampaignStatus
}

export function useCanSwitch(): boolean {
  const { canEditSettings } = useAuth()
  const gate = useFeatureGate()
  return canEditSettings && gate('action.adsPause')
}

export function SwitchControls({ items, connections, adId, onDone }: { items: SwitchItem[]; connections: AdsConnectionState[]; adId?: string; onDone: () => void }) {
  const t = useTranslations('Ads.actions')
  const can = useCanSwitch()
  const [asking, setAsking] = useState<boolean | null>(null) // true = turn on, false = pause
  const [busy, setBusy] = useState(false)
  if (!can || items.length === 0) return null

  // Pausing covers anything switched on, even a finished one; turning on only what can still run.
  const toPause = items.filter((i) => i.switchedOn)
  const toResume = items.filter((i) => !i.switchedOn && i.status !== 'ended')
  const blocked = items.some((i) => !connections.find((c) => c.network === i.network)?.canManage)
  const targets = asking === null ? [] : asking ? toResume : toPause

  const run = async () => {
    setBusy(true)
    try {
      const { results } = await api<{ results: SwitchResult[] }>('/api/ads/campaigns/status', {
        method: 'POST',
        body: JSON.stringify({ on: asking, ids: targets.map((i) => i.id), ...(adId ? { adId } : {}) }),
      })
      const done = results.filter((r) => r.ok).length
      if (done) toast.success(t('done', { count: done }))
      for (const r of results.filter((r) => !r.ok)) {
        const reason = r.error === 'ended' || r.error === 'reconnect' || r.error === 'not_found' ? t(`reasons.${r.error}`) : r.error
        toast.error(`${r.name}: ${reason}`)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('failed'))
    } finally {
      setBusy(false)
      setAsking(null)
      onDone()
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {toPause.length > 0 ? (
        <Button variant="outline" size="sm" disabled={busy || blocked} onClick={() => setAsking(false)}>
          <Pause className="size-4" />
          {items.length > 1 ? t('pauseCount', { count: toPause.length }) : t('pause')}
        </Button>
      ) : null}
      {toResume.length > 0 ? (
        <Button variant="outline" size="sm" disabled={busy || blocked} onClick={() => setAsking(true)}>
          <Play className="size-4" />
          {items.length > 1 ? t('resumeCount', { count: toResume.length }) : t('resume')}
        </Button>
      ) : null}
      {blocked && (toPause.length > 0 || toResume.length > 0) ? (
        <p className="text-muted-foreground text-xs">
          {t('reasons.reconnect')}{' '}
          <Link href="/integrations/meta_ads" className="text-primary font-medium hover:underline">
            Meta Ads
          </Link>
        </p>
      ) : null}

      {asking !== null ? (
        <Dialog open onOpenChange={(o) => !o && !busy && setAsking(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{asking ? t('resumeTitle') : t('pauseTitle')}</DialogTitle>
              <DialogDescription>{asking ? t('resumeBody') : t('pauseBody')}</DialogDescription>
            </DialogHeader>
            <ul className="max-h-48 list-disc space-y-1 overflow-y-auto pl-5 text-sm">
              {targets.map((i) => (
                <li key={i.id}>{i.name}</li>
              ))}
            </ul>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setAsking(null)}>
                {t('cancel')}
              </Button>
              <Button disabled={busy} onClick={() => void run()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {asking ? t('resume') : t('pause')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}
