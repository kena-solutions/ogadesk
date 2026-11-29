'use client'

// Meta Conversion Leads / TikTok Conversions on the integration detail page: paste the dataset + token from Events
// Manager, choose which deal events are sent, send a test event.

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2, Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { Switch } from '@/components/ui/switch'
import { api, type Integration } from '@/components/settings/integrations-panel'

interface Cfg {
  dataset_id?: string
  test_event_code?: string | null
  events?: { lead?: boolean; won?: boolean }
}

export function ConversionsConnection({ network, name, row, onChange }: { network: 'meta' | 'tiktok'; name: string; row: Integration | undefined; onChange: () => void }) {
  const t = useTranslations('Integrations.conversions')
  const cfg = (row?.config ?? {}) as Cfg
  const [dataset, setDataset] = useState(cfg.dataset_id ?? '')
  const [token, setToken] = useState('')
  const [testCode, setTestCode] = useState(cfg.test_event_code ?? '')
  const [busy, setBusy] = useState<'save' | 'test' | 'events' | 'remove' | null>(null)
  const [confirm, setConfirm] = useState(false)
  const events = { lead: cfg.events?.lead !== false, won: cfg.events?.won !== false }

  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setBusy(kind)
    try {
      await fn()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('failed'))
    } finally {
      setBusy(null)
      onChange()
    }
  }

  const save = () =>
    run('save', async () => {
      await api('/api/integrations/conversions', { method: 'POST', body: JSON.stringify({ network, dataset_id: dataset, test_event_code: testCode || undefined, ...(token ? { access_token: token } : {}) }) })
      setToken('')
      toast.success(t('saved'))
    })

  const setEvent = (key: 'lead' | 'won', value: boolean) =>
    run('events', async () => {
      await api(`/api/integrations/${row!.id}/conversions`, { method: 'POST', body: JSON.stringify({ action: 'settings', events: { ...events, [key]: value } }) })
    })

  const test = () =>
    run('test', async () => {
      const r = await api<{ ok: boolean; error?: string }>(`/api/integrations/${row!.id}/conversions`, { method: 'POST', body: JSON.stringify({ action: 'test' }) })
      if (r.ok) toast.success(t('testSent'))
      else toast.error(r.error || t('failed'))
    })

  const remove = async () => {
    if (!confirm) {
      setConfirm(true)
      setTimeout(() => setConfirm(false), 4000)
      return
    }
    await run('remove', async () => {
      await api(`/api/integrations/${row!.id}`, { method: 'DELETE' })
      toast.success(t('removed'))
    })
    setConfirm(false)
  }

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">{t(`how.${network}`)}</p>

      {row && (row.status === 'needs_reauth' || row.status === 'error') ? <p className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm dark:border-red-900 dark:bg-red-950/30">{row.last_error || t('needsReauth')}</p> : null}

      <div className="space-y-1.5">
        <Label htmlFor="conv-dataset">{t(`dataset.${network}`)}</Label>
        <Input id="conv-dataset" value={dataset} onChange={(e) => setDataset(e.target.value)} autoComplete="off" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="conv-token">{t('token')}</Label>
        <PasswordInput id="conv-token" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" placeholder={row?.secret_hints?.access_token ? t('tokenKept', { hint: row.secret_hints.access_token }) : ''} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="conv-test">
          {t('testCode')} <span className="text-muted-foreground text-xs">{t('optional')}</span>
        </Label>
        <Input id="conv-test" value={testCode} onChange={(e) => setTestCode(e.target.value)} autoComplete="off" />
        <p className="text-muted-foreground text-xs">{t('testCodeHelp')}</p>
      </div>
      <Button disabled={busy !== null || !dataset.trim() || (!row && !token.trim())} onClick={() => void save()}>
        {busy === 'save' ? <Loader2 className="size-4 animate-spin" /> : null}
        {row ? t('save') : t('connect', { name })}
      </Button>

      {row ? (
        <div className="space-y-4 border-t pt-4">
          <h3 className="text-sm font-semibold">{t('events.title')}</h3>
          {(['lead', 'won'] as const).map((k) => (
            <div key={k} className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium">{t(`events.${k}`)}</p>
                <p className="text-muted-foreground text-xs">{t(`events.${k}Help.${network}`)}</p>
              </div>
              <Switch checked={events[k]} disabled={busy !== null} onCheckedChange={(v) => void setEvent(k, v === true)} aria-label={t(`events.${k}`)} />
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy !== null || !testCode.trim() || testCode !== (cfg.test_event_code ?? '')} onClick={() => void test()}>
              {busy === 'test' ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              {t('sendTest')}
            </Button>
            <Button variant="ghost" className="text-destructive" disabled={busy !== null} onClick={() => void remove()}>
              {confirm ? t('confirmRemove') : t('remove')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
