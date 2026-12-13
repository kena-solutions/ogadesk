'use client'

// Google Contacts on the integration detail page. One calm block: who is connected and when it last synced, then four
// plain settings. Every change saves at once. No boxes inside boxes.

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { api, type Integration } from '@/components/settings/integrations-panel'
import { useAuth } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

interface Cfg {
  email?: string
  push?: boolean
  pull?: boolean
  remove_on_delete?: boolean
  tag_ids?: string[]
  last_synced_at?: string
  linked?: number
  from_google?: number
  pull_full?: boolean
  google_total?: number
  pull_done?: number
  send_total?: number
  pending?: boolean
}
interface Tag {
  id: string
  name: string
}

const CONNECT_URL = '/api/integrations/google/start?kind=google_contacts'

function Row({ title, hint, checked, onChange, disabled }: { title: string; hint: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-6 py-4">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-muted-foreground mt-0.5 text-sm">{hint}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={title} />
    </div>
  )
}

export function GoogleContactsConnection({ row, platformOk, onChange }: { row: Integration | undefined; platformOk: boolean; onChange: () => void }) {
  const t = useTranslations('Integrations.googleContacts')
  const locale = useLocale()
  const { accountId } = useAuth()
  const cfg = (row?.config ?? {}) as Cfg
  const [settings, setSettings] = useState({ push: cfg.push !== false, pull: cfg.pull !== false, remove_on_delete: cfg.remove_on_delete === true, tag_ids: cfg.tag_ids ?? [] })
  const [tags, setTags] = useState<Tag[]>([])
  const [busy, setBusy] = useState<'sync' | 'remove' | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [only, setOnly] = useState((cfg.tag_ids ?? []).length > 0)
  const [now] = useState(() => Date.now())

  useEffect(() => {
    if (!row || !accountId) return
    let alive = true
    void createClient()
      .from('tags')
      .select('id, name')
      .eq('account_id', accountId)
      .order('name')
      .then(({ data }) => alive && setTags((data as Tag[] | null) ?? []))
    return () => {
      alive = false
    }
  }, [row, accountId])

  if (!row) {
    return (
      <div className="space-y-4">
        {!platformOk ? <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">{t('notConfigured')}</p> : null}
        <p className="text-muted-foreground text-sm">{t('intro')}</p>
        <Button disabled={!platformOk} onClick={() => (window.location.href = CONNECT_URL)}>
          {t('connect')}
        </Button>
      </div>
    )
  }

  const save = async (next: typeof settings) => {
    const prev = settings
    setSettings(next)
    try {
      await api(`/api/integrations/${row.id}/google-contacts`, { method: 'POST', body: JSON.stringify({ action: 'settings', ...next }) })
      onChange()
    } catch (e) {
      setSettings(prev)
      toast.error(e instanceof Error ? e.message : t('failed'))
    }
  }

  const syncNow = async () => {
    setBusy('sync')
    try {
      const r = await api<{ ok: boolean; error?: string }>(`/api/integrations/${row.id}/google-contacts`, { method: 'POST', body: JSON.stringify({ action: 'sync' }) })
      if (r.ok) toast.success(t('synced'))
      else toast.error(r.error ?? t('failed'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('failed'))
    } finally {
      setBusy(null)
      onChange()
    }
  }

  const disconnect = async () => {
    setBusy('remove')
    try {
      await api(`/api/integrations/${row.id}`, { method: 'DELETE' })
      toast.success(t('disconnected'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('failed'))
    } finally {
      setBusy(null)
      setConfirm(false)
      onChange()
    }
  }

  const needsReconnect = row.status === 'needs_reauth'
  const last = cfg.last_synced_at ? Date.parse(cfg.last_synced_at) : null
  const ago = (() => {
    if (!last) return null
    const mins = Math.max(0, Math.round((now - last) / 60000))
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
    return mins < 60 ? rtf.format(-mins, 'minute') : mins < 1440 ? rtf.format(-Math.round(mins / 60), 'hour') : rtf.format(-Math.round(mins / 1440), 'day')
  })()
  // While a big first sync is under way: how far each direction is. Afterwards: the quiet "N synced from Google" line.
  const parts: string[] = []
  if (cfg.pending && cfg.pull !== false && cfg.pull_full && typeof cfg.google_total === 'number') parts.push(t('progressFrom', { done: Math.min(cfg.pull_done ?? 0, cfg.google_total), total: cfg.google_total }))
  if (cfg.pending && cfg.push !== false && typeof cfg.send_total === 'number') parts.push(t('progressTo', { done: Math.min(cfg.linked ?? 0, cfg.send_total), total: cfg.send_total }))
  const status = needsReconnect
    ? t('statusReconnect')
    : cfg.pending
      ? [t('statusSyncing'), ...parts].join(' · ')
      : last
        ? t('statusFromGoogle', { count: cfg.from_google ?? 0, when: ago ?? '' })
        : t('statusWaiting')

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{cfg.email ?? row.name}</p>
          <p className={cn('mt-0.5 text-sm', needsReconnect || row.last_error ? 'text-destructive' : 'text-muted-foreground')}>{row.last_error && !needsReconnect ? row.last_error : status}</p>
        </div>
        <div className="flex items-center gap-2">
          {needsReconnect ? (
            <Button size="sm" onClick={() => (window.location.href = `${CONNECT_URL}&reconnect=1`)}>
              {t('reconnect')}
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => void syncNow()} disabled={busy !== null}>
              {busy === 'sync' ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              {t('syncNow')}
            </Button>
          )}
        </div>
      </div>

      <div className="divide-border mt-4 divide-y border-t">
        <Row title={t('push.title')} hint={t('push.hint')} checked={settings.push} onChange={(on) => void save({ ...settings, push: on })} />
        {settings.push ? (
          <div className="py-4">
            <p className="text-sm font-medium">{t('which.title')}</p>
            <div className="bg-muted mt-2 inline-flex rounded-lg p-0.5 text-sm" role="radiogroup" aria-label={t('which.title')}>
              {([false, true] as const).map((v) => (
                <button
                  key={String(v)}
                  type="button"
                  role="radio"
                  aria-checked={only === v}
                  onClick={() => {
                    setOnly(v)
                    if (!v) void save({ ...settings, tag_ids: [] })
                  }}
                  className={cn('rounded-md px-3 py-1', only === v ? 'bg-background shadow-xs' : 'text-muted-foreground')}
                >
                  {v ? t('which.tagged') : t('which.all')}
                </button>
              ))}
            </div>
            {only ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {tags.length === 0 ? <p className="text-muted-foreground text-sm">{t('which.noTags')}</p> : null}
                {tags.map((tag) => {
                  const on = settings.tag_ids.includes(tag.id)
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => void save({ ...settings, tag_ids: on ? settings.tag_ids.filter((x) => x !== tag.id) : [...settings.tag_ids, tag.id] })}
                      className={cn('rounded-full border px-3 py-1 text-sm transition-colors', on ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')}
                    >
                      {tag.name}
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        ) : null}
        <Row title={t('pull.title')} hint={t('pull.hint')} checked={settings.pull} onChange={(on) => void save({ ...settings, pull: on })} />
        <Row title={t('remove.title')} hint={t('remove.hint')} checked={settings.remove_on_delete} onChange={(on) => void save({ ...settings, remove_on_delete: on })} />
      </div>

      <div className="mt-2 border-t pt-4">
        {confirm ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-muted-foreground">{t('disconnectConfirm')}</span>
            <Button size="sm" variant="destructive" onClick={() => void disconnect()} disabled={busy !== null}>
              {t('disconnect')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              {t('cancel')}
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="ghost" className="text-muted-foreground -ml-2" onClick={() => setConfirm(true)}>
            {t('disconnect')}
          </Button>
        )}
      </div>
    </div>
  )
}
