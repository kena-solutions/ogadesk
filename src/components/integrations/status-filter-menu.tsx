'use client'

// A small "Appointment ▾" / "Payment ▾" dropdown (one value at a time) for the Inbox filter bar and the Contacts toolbar.

import { ChevronDown } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { statusFilter, type StatusFilterKind } from '@/lib/integrations/status-filters'

export function StatusFilterMenu({ kind, value, onChange, className }: { kind: StatusFilterKind; value: string | null; onChange: (value: string | null) => void; className?: string }) {
  const t = useTranslations('IntegrationFilters')
  const def = statusFilter(kind)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn('hover:bg-muted inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs', value ? 'text-primary' : 'text-muted-foreground hover:text-foreground', className)}
      >
        <span className="truncate">{value ? `${t(kind)}: ${t(`values.${value}`)}` : t(kind)}</span>
        <ChevronDown className="h-3 w-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="border-border bg-popover w-48">
        <DropdownMenuItem onClick={() => onChange(null)} className={cn('text-sm', value === null ? 'text-primary' : 'text-popover-foreground')}>
          {t('any')}
        </DropdownMenuItem>
        {def.values.map((v) => (
          <DropdownMenuItem key={v} onClick={() => onChange(v)} className={cn('text-sm', value === v ? 'text-primary' : 'text-popover-foreground')}>
            {t(`values.${v}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
