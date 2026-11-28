'use client'

import { ChevronDown, Copy, EyeOff, Globe, RotateCcw } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { BulkAction, BulkActionItem } from './bulk-actions'

const ICONS = { publish: Globe, unpublish: EyeOff, duplicate: Copy, restore: RotateCcw } as const

/** One "Actions" dropdown for the Forms selection bar, like the Contacts one. */
export function FormsBulkActionsMenu({ items, disabled, onAction }: { items: BulkActionItem[]; disabled?: boolean; onAction: (a: BulkAction) => void }) {
  const t = useTranslations('Forms.list.bulk')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={<Button variant="outline" size="sm" className="border-border text-foreground" />}>
        {t('actions')}
        <ChevronDown className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="bg-popover border-border">
        {items.map((i) => {
          const Icon = ICONS[i.action as keyof typeof ICONS]
          return (
            <DropdownMenuItem key={i.action} disabled={!i.enabled} onClick={() => onAction(i.action)}>
              {Icon ? <Icon className="size-4" /> : null}
              {t(i.action)}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
