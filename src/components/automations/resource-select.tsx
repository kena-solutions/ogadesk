'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2, RefreshCw } from 'lucide-react'

import { cn } from '@/lib/utils'
import type { Resource } from './use-automation-resources'

export const SELECT_CLASS = 'w-full min-w-0 rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none'

export interface Option {
  value: string
  label: string
  /** Options with the same group are listed under it. */
  group?: string
}

/** Reloads a list, spinning while it does. */
export function RefreshButton({ resource }: { resource: Pick<Resource<unknown>, 'loading' | 'reload'> }) {
  const t = useTranslations('Automations.builder.resource')
  return (
    <button
      type="button"
      onClick={resource.reload}
      disabled={resource.loading}
      aria-label={t('refresh')}
      title={t('refresh')}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground hover:text-foreground disabled:opacity-60"
    >
      {resource.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
    </button>
  )
}

/** Under a list: that it failed to load, or that there is nothing yet and where to make one. */
export function ResourceNote({ resource, empty, emptyText, createHref }: { resource: Resource<unknown>; empty: boolean; emptyText?: string; createHref?: string }) {
  const t = useTranslations('Automations.builder.resource')
  if (resource.failed) return <p className="mt-1 text-[11px] text-destructive" role="alert">{t('failed')}</p>
  if (!resource.loaded || !empty || !emptyText) return null
  return (
    <p className="mt-1 text-[11px] text-muted-foreground">
      {emptyText}{' '}
      {createHref && (
        // A new tab, so the automation being edited is not lost.
        <a href={createHref} target="_blank" rel="noreferrer" className="font-medium text-primary underline-offset-2 hover:underline">
          {t('create')}
        </a>
      )}
    </p>
  )
}

/** A dropdown over a loaded list, with a loading state and a refresh button. */
export function ResourceSelect({
  resource,
  value,
  onChange,
  options,
  placeholder,
  label,
  emptyText,
  createHref,
  leading,
  disabled,
}: {
  resource: Resource<unknown>
  value: string
  onChange: (v: string) => void
  options: Option[]
  /** The choice for "nothing picked". */
  placeholder?: string
  label?: string
  emptyText?: string
  createHref?: string
  leading?: ReactNode
  disabled?: boolean
}) {
  const t = useTranslations('Automations.builder.resource')
  const waiting = resource.loading && !resource.loaded
  const groups = [...new Set(options.map((o) => o.group))]
  const known = !value || options.some((o) => o.value === value)
  const render = (list: Option[]) =>
    list.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ))
  return (
    <div>
      <div className="flex items-center gap-2">
        {leading}
        <select value={value} onChange={(e) => onChange(e.target.value)} disabled={waiting || disabled} aria-busy={resource.loading} aria-label={label} className={cn(SELECT_CLASS, waiting && 'opacity-60')}>
          {waiting ? (
            <option value={value}>{t('loading')}</option>
          ) : (
            <>
              {placeholder !== undefined && <option value="">{placeholder}</option>}
              {groups.map((group) =>
                group ? (
                  <optgroup key={group} label={group}>
                    {render(options.filter((o) => o.group === group))}
                  </optgroup>
                ) : (
                  render(options.filter((o) => !o.group))
                ),
              )}
              {/* A saved choice that is gone stays visible, so editing does not silently drop it. */}
              {!known && <option value={value}>{t('unknown')}</option>}
            </>
          )}
        </select>
        <RefreshButton resource={resource} />
      </div>
      <ResourceNote resource={resource} empty={resource.items.length === 0} emptyText={emptyText} createHref={createHref} />
    </div>
  )
}
