'use client'

import { Info } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** A small (i) that explains a field. The text shows only on hover or keyboard focus, so labels stay short. */
export function InfoHint({ text, label }: { text: string; label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<button type="button" onClick={(e) => e.preventDefault()} aria-label={label ?? text} className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-4 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none" />}
      >
        <Info className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent className="max-w-60 text-pretty">{text}</TooltipContent>
    </Tooltip>
  )
}
