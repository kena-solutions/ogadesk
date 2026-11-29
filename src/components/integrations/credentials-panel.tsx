'use client'

// "App credentials" on an integration's page, for integrations the platform lets a workspace override with its own
// app keys (mode `customer` or `both`, set in the admin console). Secrets are write-only: only hints come back.

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/components/settings/integrations-panel'

export interface KeyStatus {
  mode: 'platform' | 'customer' | 'both'
  platform: boolean
  own: boolean
  fields: { name: string; secret: boolean; value: string | null; hint: string | null }[]
}

export function CredentialsPanel({ id, status, onChange }: { id: string; status: KeyStatus; onChange: () => void }) {
  const t = useTranslations('Integrations.credentials')
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const dirty = Object.values(draft).some((v) => v.trim())

  const call = async (method: 'PUT' | 'DELETE', body?: unknown) => {
    setBusy(true)
    try {
      await api(`/api/integrations/credentials/${id}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
      toast.success(method === 'PUT' ? t('saved') : t('removed'))
      setDraft({})
      onChange()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        {status.own ? t('usingOwn') : status.mode === 'customer' ? t('needOwn') : status.platform ? t('usingPlatform') : t('platformMissing')}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {status.fields.map((f) => (
          <div key={f.name} className="space-y-1.5">
            <Label htmlFor={`cred-${f.name}`}>{t(`fields.${f.name}`)}</Label>
            <Input
              id={`cred-${f.name}`}
              type={f.secret ? 'password' : 'text'}
              autoComplete="off"
              value={draft[f.name] ?? (f.secret ? '' : (f.value ?? ''))}
              placeholder={f.secret ? (f.hint ?? '') : ''}
              onChange={(e) => setDraft((d) => ({ ...d, [f.name]: e.target.value }))}
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !dirty} onClick={() => void call('PUT', { values: draft })}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('save')}
        </Button>
        {status.own && status.mode === 'both' ? (
          <Button variant="outline" disabled={busy} onClick={() => void call('DELETE')}>
            {t('usePlatform')}
          </Button>
        ) : null}
      </div>
      <p className="text-muted-foreground text-xs">{t('help')}</p>
    </div>
  )
}
