'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronDown, X } from 'lucide-react'

import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { RefreshButton, ResourceNote } from './resource-select'
import { useResource } from './use-automation-resources'

/** Pick several tags: a searchable checklist, with the picked ones shown as removable chips. */
export function TagMultiSelect({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const t = useTranslations('Automations.builder.triggerConfig')
  const tr = useTranslations('Automations.builder.resource')
  const resource = useResource('tags')
  const tags = resource.items
  const waiting = resource.loading && !resource.loaded
  const [search, setSearch] = useState('')
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])
  const shown = tags.filter((tag) => tag.name.toLowerCase().includes(search.trim().toLowerCase()))

  return (
    <div className="space-y-2">
      {value.length > 0 && !waiting && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((id) => {
            const tag = tags.find((x) => x.id === id)
            const name = tag?.name ?? t('unknownTag')
            return (
              <li key={id} className="flex max-w-full items-center gap-1.5 rounded-full border border-border bg-muted py-0.5 pl-2 pr-1 text-xs text-foreground">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tag?.color ?? 'transparent' }} aria-hidden />
                <span className="truncate">{name}</span>
                <button type="button" onClick={() => toggle(id)} aria-label={t('removeTag', { name })} className="rounded-full p-0.5 text-muted-foreground hover:text-foreground">
                  <X className="h-3 w-3" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <Popover>
          <PopoverTrigger disabled={waiting} className="flex w-full min-w-0 items-center justify-between rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground disabled:opacity-60">
            {waiting ? tr('loading') : value.length > 0 ? t('tagsPicked', { count: value.length }) : t('pickTags')}
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72">
            {tags.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('noTags')}</p>
            ) : (
              <>
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('searchTags')} aria-label={t('searchTags')} className="bg-muted" />
                <div className="max-h-56 overflow-y-auto">
                  {shown.map((tag) => (
                    <label key={tag.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-sm hover:bg-muted">
                      <Checkbox checked={value.includes(tag.id)} onCheckedChange={() => toggle(tag.id)} />
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} aria-hidden />
                      <span className="truncate">{tag.name}</span>
                    </label>
                  ))}
                  {shown.length === 0 && <p className="px-1.5 py-1.5 text-xs text-muted-foreground">{t('noTagMatch')}</p>}
                </div>
              </>
            )}
          </PopoverContent>
        </Popover>
        <RefreshButton resource={resource} />
      </div>
      <ResourceNote resource={resource} empty={tags.length === 0} emptyText={t('noTags')} createHref="/settings?tab=fields" />
    </div>
  )
}
