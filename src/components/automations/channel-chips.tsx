'use client'

import { useTranslations } from 'next-intl'

import { useAuth } from '@/hooks/use-auth'
import { CHANNEL_IDS, DEFAULT_WORKSPACE_CHANNELS, type ChannelId } from '@/lib/channels/registry'
import { cn } from '@/lib/utils'

/** Which of the workspace's channels a trigger listens on. Also keeps a channel already saved, so it can be removed. */
export function ChannelChips({ allowed, value, onChange }: { allowed: readonly ChannelId[]; value: ChannelId[]; onChange: (channels: ChannelId[]) => void }) {
  const t = useTranslations('Channels')
  const tc = useTranslations('Automations.builder.triggerConfig')
  const { channels } = useAuth()
  const visible: readonly string[] = channels ?? DEFAULT_WORKSPACE_CHANNELS
  const shown = CHANNEL_IDS.filter((c) => allowed.includes(c) && visible.includes(c))
  const picked = shown.filter((c) => value.includes(c))

  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{tc('channels')}</p>
      <div className="flex flex-wrap gap-1.5">
        {shown.map((c) => {
          const on = value.includes(c)
          return (
            <button
              key={c}
              type="button"
              aria-pressed={on}
              // The last one stays on: a trigger with no channel would never run.
              onClick={() => (on && picked.length === 1 ? undefined : onChange(on ? picked.filter((x) => x !== c) : [...picked, c]))}
              className={cn('rounded-full border px-2.5 py-1 text-xs font-medium transition-colors', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:bg-muted')}
            >
              {t(c)}
            </button>
          )
        })}
      </div>
      {picked.length === 0 && <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">{tc('pickChannel')}</p>}
      {picked.includes('email') && <p className="mt-1 text-[11px] text-muted-foreground">{tc('emailRules')}</p>}
    </div>
  )
}
