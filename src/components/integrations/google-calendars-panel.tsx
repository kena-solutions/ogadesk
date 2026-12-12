'use client'

// The calendars of a connected Google account, on the Google Calendar integration page: tick the ones OgaDesk may use
// (free times look at all of them), pick the default (where the AI books and where "Book now" starts), and create,
// rename or delete calendars. Ticks and the default save at once. Delete really removes the calendar in Google.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Check, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { CalendarEntry } from '@/lib/integrations/google-calendars'

interface Listing {
  calendars: CalendarEntry[]
  listed: boolean
  selected: string[]
  defaultId: string | null
}

const RECONNECT_URL = '/api/integrations/google/start?reconnect=1'

async function call(method: string, body?: unknown, query = ''): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const res = await fetch(`/api/integrations/google/calendars${query}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { ok: res.ok, status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> }
}

export function GoogleCalendarsPanel({ integrationId }: { integrationId: string }) {
  const t = useTranslations('Integrations.calendars')
  const [data, setData] = useState<Listing | null>(null)
  const [failed, setFailed] = useState(false)
  const [needsReconnect, setNeedsReconnect] = useState(false)
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [deleting, setDeleting] = useState<CalendarEntry | null>(null)
  const saveSeq = useRef(0)

  const load = useCallback(async () => {
    const r = await call('GET', undefined, `?integration_id=${encodeURIComponent(integrationId)}`)
    if (!r.ok) {
      setFailed(true)
      return
    }
    setFailed(false)
    setData(r.json as unknown as Listing)
  }, [integrationId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  // Ticks and the default save at once; the newest save wins if several are clicked quickly.
  const save = async (selected: string[], defaultId: string | null) => {
    if (!data) return
    const seq = ++saveSeq.current
    const previous = data
    setData({ ...data, selected, defaultId })
    const r = await call('PUT', { integration_id: integrationId, calendar_ids: selected, default_id: defaultId })
    if (seq !== saveSeq.current) return
    if (!r.ok) {
      setData(previous)
      toast.error(String(r.json.error ?? t('saveFailed')))
      return
    }
    setData((d) => (d ? { ...d, selected: r.json.selected as string[], defaultId: r.json.defaultId as string } : d))
  }

  const toggle = (c: CalendarEntry, on: boolean) => {
    if (!data) return
    const selected = on ? [...data.selected, c.id] : data.selected.filter((id) => id !== c.id)
    if (selected.length === 0) {
      toast.error(t('keepOne'))
      return
    }
    const defaultId = data.defaultId && selected.includes(data.defaultId) ? data.defaultId : selected[0]!
    void save(selected, defaultId)
  }

  // A manage call: on "needs reconnect" the controls give way to a reconnect button instead of an error toast.
  const manage = async (method: string, body: Record<string, unknown>, okMessage: string): Promise<boolean> => {
    setBusy(true)
    try {
      const r = await call(method, { integration_id: integrationId, ...body })
      if (r.status === 403 && r.json.needsReconnect === true) {
        setNeedsReconnect(true)
        return false
      }
      if (!r.ok) {
        toast.error(String(r.json.error ?? t('saveFailed')))
        return false
      }
      toast.success(okMessage)
      await load()
      return true
    } finally {
      setBusy(false)
    }
  }

  if (failed) return null
  if (!data) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 py-2 text-sm">
        <Loader2 className="size-4 animate-spin" />
        {t('loading')}
      </div>
    )
  }
  if (!data.listed) {
    // Google would not list calendars (a connection from before calendar permissions existed).
    return (
      <p className="text-muted-foreground text-sm">
        {t('cannotList')}{' '}
        <button type="button" className="text-primary underline" onClick={() => (window.location.href = RECONNECT_URL)}>
          {t('reconnect')}
        </button>
      </p>
    )
  }

  const writable = data.calendars.filter((c) => c.canWrite)
  const readOnly = data.calendars.filter((c) => !c.canWrite)

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">{t('title')}</p>
          <p className="text-muted-foreground text-xs">{t('help')}</p>
        </div>
        {!creating ? (
          <Button type="button" size="sm" variant="outline" className="shrink-0 gap-1" disabled={busy || needsReconnect} onClick={() => setCreating(true)}>
            <Plus className="size-3.5" />
            {t('new')}
          </Button>
        ) : null}
      </div>

      {needsReconnect ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          {t('needsReconnect')}{' '}
          <button type="button" className="underline" onClick={() => (window.location.href = RECONNECT_URL)}>
            {t('reconnect')}
          </button>
        </p>
      ) : null}

      {creating ? (
        <form
          className="flex items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!newName.trim()) return
            if (await manage('POST', { name: newName.trim() }, t('created'))) {
              setCreating(false)
              setNewName('')
            }
          }}
        >
          <Input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t('namePlaceholder')} maxLength={100} aria-label={t('namePlaceholder')} />
          <Button type="submit" size="sm" disabled={busy || !newName.trim()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : t('create')}
          </Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-label={t('cancel')} onClick={() => { setCreating(false); setNewName('') }}>
            <X className="size-4" />
          </Button>
        </form>
      ) : null}

      <ul className="divide-y rounded-lg border">
        {writable.map((c) => {
          const on = data.selected.includes(c.id)
          const isDefault = data.defaultId === c.id
          const editing = renaming?.id === c.id
          return (
            <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
              <Checkbox checked={on} onCheckedChange={(v) => toggle(c, v === true)} aria-label={c.name} />
              <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: c.color ?? 'var(--muted-foreground)' }} aria-hidden />
              {editing ? (
                <form
                  className="flex min-w-0 flex-1 items-center gap-1"
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (!renaming.name.trim()) return
                    if (await manage('PATCH', { calendar_id: c.id, name: renaming.name.trim() }, t('renamed'))) setRenaming(null)
                  }}
                >
                  <Input autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} maxLength={100} className="h-8" aria-label={t('rename')} />
                  <Button type="submit" size="icon-sm" variant="ghost" aria-label={t('save')} disabled={busy}>
                    <Check className="size-4" />
                  </Button>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={t('cancel')} onClick={() => setRenaming(null)}>
                    <X className="size-4" />
                  </Button>
                </form>
              ) : (
                <span className="min-w-0 flex-1 truncate text-sm">
                  {c.name}
                  {c.primary ? <span className="text-muted-foreground ml-1.5 text-xs">· {t('primary')}</span> : null}
                </span>
              )}
              {!editing ? (
                <>
                  {isDefault ? (
                    <span className="bg-primary/10 text-primary shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium">{t('default')}</span>
                  ) : on ? (
                    <button type="button" className="text-muted-foreground hover:text-foreground shrink-0 text-xs underline" onClick={() => void save(data.selected, c.id)}>
                      {t('makeDefault')}
                    </button>
                  ) : null}
                  {c.canManage ? (
                    <>
                      <Button type="button" size="icon-sm" variant="ghost" aria-label={t('rename')} disabled={busy || needsReconnect} onClick={() => setRenaming({ id: c.id, name: c.name })}>
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button type="button" size="icon-sm" variant="ghost" aria-label={t('delete')} disabled={busy || needsReconnect} onClick={() => setDeleting(c)}>
                        <Trash2 className="size-3.5" />
                      </Button>
                    </>
                  ) : null}
                </>
              ) : null}
            </li>
          )
        })}
      </ul>

      {readOnly.length > 0 ? <p className="text-muted-foreground text-xs">{t('readOnly', { count: readOnly.length })}</p> : null}

      <Dialog open={!!deleting} onOpenChange={(o) => !o && !busy && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('deleteTitle', { name: deleting?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('deleteBody')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setDeleting(null)}>
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                if (!deleting) return
                await manage('DELETE', { calendar_id: deleting.id }, t('deleted'))
                setDeleting(null)
              }}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : t('deleteConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
