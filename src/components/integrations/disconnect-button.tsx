'use client'

// The Disconnect button in an integration's header (right of its name and "Connected" tag) and the confirmation it opens.
// Google Contacts adds two optional clean-ups, both off by default: delete the contacts that came in from Google, and
// delete the contacts OgaDesk sent to Google.

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RequireRole } from '@/components/auth/require-role'
import { api, type Integration } from '@/components/settings/integrations-panel'

interface Preview {
  fromGoogle: number
  sentToGoogle: number
}

function Option({ checked, onChange, title, hint, disabled }: { checked: boolean; onChange: (on: boolean) => void; title: string; hint: string; disabled?: boolean }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm">
      <Checkbox className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={(on) => onChange(Boolean(on))} />
      <span className="min-w-0">
        <span className="block font-medium">{title}</span>
        <span className="text-muted-foreground mt-0.5 block text-xs">{hint}</span>
      </span>
    </label>
  )
}

export function DisconnectButton({ name, row, onDone }: { name: string; row: Integration; onDone: () => void }) {
  const t = useTranslations('Integrations.disconnectDialog')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const isContacts = row.kind === ('google_contacts' as Integration['kind'])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [deleteHere, setDeleteHere] = useState(false)
  const [deleteGoogle, setDeleteGoogle] = useState(false)

  useEffect(() => {
    if (!open || !isContacts) return
    let alive = true
    void api<Preview & { ok: boolean }>(`/api/integrations/${row.id}/google-contacts`, { method: 'POST', body: JSON.stringify({ action: 'preview' }) })
      .then((p) => alive && setPreview({ fromGoogle: p.fromGoogle, sentToGoogle: p.sentToGoogle }))
      .catch(() => alive && setPreview({ fromGoogle: 0, sentToGoogle: 0 }))
    return () => {
      alive = false
    }
  }, [open, isContacts, row.id])

  const close = () => {
    if (busy) return
    setOpen(false)
    setDeleteHere(false)
    setDeleteGoogle(false)
  }

  const confirm = async () => {
    setBusy(true)
    try {
      if (isContacts) {
        const r = await api<{ ok: boolean; error?: string; deletedHere?: number; deletedInGoogle?: number }>(`/api/integrations/${row.id}/google-contacts`, {
          method: 'POST',
          body: JSON.stringify({ action: 'disconnect', delete_ogadesk_contacts: deleteHere, delete_google_contacts: deleteGoogle }),
        })
        if (!r.ok) throw new Error(r.error || t('failed'))
      } else {
        await api(`/api/integrations/${row.id}`, { method: 'DELETE' })
      }
      toast.success(t('done', { name }))
      setOpen(false)
      onDone()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('failed'))
    } finally {
      setBusy(false)
    }
  }

  const deleting = deleteHere || deleteGoogle
  return (
    <RequireRole min="admin">
      <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => setOpen(true)}>
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('title', { name })}</DialogTitle>
            <DialogDescription>{isContacts ? t('bodyContacts') : row.kind === ('meta_ads' as Integration['kind']) ? t('bodyMetaAds') : t('body')}</DialogDescription>
          </DialogHeader>
          {isContacts ? (
            <div className="space-y-3">
              {!preview ? (
                <div className="flex justify-center py-4">
                  <Loader2 className="text-muted-foreground size-5 animate-spin" />
                </div>
              ) : (
                <>
                  <Option checked={deleteHere} onChange={setDeleteHere} disabled={busy || preview.fromGoogle === 0} title={t('deleteHere.title', { count: preview.fromGoogle })} hint={t('deleteHere.hint')} />
                  <Option checked={deleteGoogle} onChange={setDeleteGoogle} disabled={busy || preview.sentToGoogle === 0} title={t('deleteGoogle.title', { count: preview.sentToGoogle })} hint={t('deleteGoogle.hint')} />
                  {deleting ? <p className="text-destructive text-xs">{t('cannotUndo')}</p> : null}
                </>
              )}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={busy}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" onClick={() => void confirm()} disabled={busy || (isContacts && !preview)}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {deleting ? t('confirmDelete') : t('confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </RequireRole>
  )
}
