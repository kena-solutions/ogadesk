'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'

import { ChannelChips } from '@/components/automations/channel-chips'
import { TagMultiSelect } from '@/components/automations/tag-multi-select'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { listTimeZones } from '@/lib/automations/time-of-day'
import { MAX_SCHEDULE_CONTACTS, scheduleRule, tagIdsOf, triggerChannels, type ScheduleAudience, type ScheduleConfig } from '@/lib/automations/trigger-config'
import { upcomingRuns } from '@/lib/broadcasts/schedule'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import type { Tag } from '@/types'

const SELECT = 'w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none'
const LABEL = 'mb-1 block text-xs font-medium text-muted-foreground'
const WORKDAYS = [1, 2, 3, 4, 5]
const REPEATS = ['daily', 'weekdays', 'weekly', 'monthly'] as const
type Repeat = (typeof REPEATS)[number]

const isWorkdays = (days: number[]) => days.length === 5 && WORKDAYS.every((d) => days.includes(d))

/** When a scheduled automation runs and who for, built by clicking: no cron expressions. */
export function ScheduleBuilder({ config, onChange, tags }: { config: Record<string, unknown>; onChange: (c: Record<string, unknown>) => void; tags: Tag[] }) {
  const t = useTranslations('Automations.builder.triggerConfig')
  const locale = useLocale()
  const { accountTimezone } = useAuth()
  const [segments, setSegments] = useState<{ id: string; name: string }[]>([])
  const value = config as Partial<ScheduleConfig>
  const set = (patch: Partial<ScheduleConfig>) => onChange({ ...value, ...patch })

  useEffect(() => {
    void createClient()
      .from('segments')
      .select('id, name')
      .order('name')
      .then(({ data }) => setSegments(data ?? []))
  }, [])

  // A new trigger, or one saved as the old free-text schedule, starts from a sensible default.
  useEffect(() => {
    if (value.frequency) return
    onChange({ frequency: 'daily', weekdays: [1], month_day: 1, time: '09:00', timezone: accountTimezone, audience: { type: 'tag', tag_ids: [] } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.frequency])

  const weekdays = value.weekdays ?? [1]
  // "Every weekday" is stored as weekly on Monday to Friday. Picking "Weekly" keeps it until a day changes.
  const [weekly, setWeekly] = useState(false)
  const repeat: Repeat = value.frequency === 'weekly' && isWorkdays(weekdays) && !weekly ? 'weekdays' : (value.frequency ?? 'daily')
  const pickRepeat = (r: Repeat) => {
    setWeekly(r === 'weekly')
    if (r === 'weekdays') set({ frequency: 'weekly', weekdays: WORKDAYS })
    else set({ frequency: r })
  }

  const timeZone = value.timezone ?? accountTimezone
  const audience: ScheduleAudience = value.audience ?? { type: 'tag', tag_ids: [] }
  const pickAudience = (type: ScheduleAudience['type']) =>
    set({ audience: type === 'segment' ? { type, segment_id: '' } : type === 'tag' ? { type, tag_ids: [] } : { type, quiet_days: 3, channels: ['whatsapp', 'web_chat'] } })

  const rule = scheduleRule(config)
  const next = rule ? upcomingRuns(rule, new Date()) : []
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: rule?.timezone })
  const dayName = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })

  return (
    <div className="space-y-3">
      <div>
        <label className={LABEL}>{t('repeats')}</label>
        <select value={repeat} onChange={(e) => pickRepeat(e.target.value as Repeat)} className={SELECT} aria-label={t('repeats')}>
          {REPEATS.map((r) => (
            <option key={r} value={r}>
              {t(`repeat.${r}`)}
            </option>
          ))}
        </select>
      </div>

      {repeat === 'weekly' && (
        <div className="flex flex-wrap gap-1.5">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const on = weekdays.includes(d)
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setWeekly(true)
                  set({ weekdays: on ? weekdays.filter((x) => x !== d) : [...weekdays, d] })
                }}
                className={cn('h-8 min-w-10 rounded-full border px-2 text-xs font-medium transition-colors', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:bg-muted')}
              >
                {dayName.format(new Date(Date.UTC(2023, 0, 1 + d)))}
              </button>
            )
          })}
        </div>
      )}

      {repeat === 'monthly' && (
        <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {t('dayOfMonth')}
          <Input type="number" min={1} max={31} value={value.month_day ?? 1} onChange={(e) => set({ month_day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} className="w-20 bg-muted" />
          {(value.month_day ?? 1) > 28 && <span>{t('monthHint')}</span>}
        </label>
      )}

      <div className="flex gap-2">
        <div className="w-28 shrink-0">
          <label className={LABEL}>{t('time')}</label>
          <Input type="time" value={value.time ?? '09:00'} onChange={(e) => set({ time: e.target.value })} className="bg-muted" aria-label={t('time')} />
        </div>
        <div className="min-w-0 flex-1">
          <label className={LABEL}>{t('timezone')}</label>
          <select value={timeZone} onChange={(e) => set({ timezone: e.target.value })} className={SELECT} aria-label={t('timezone')}>
            {listTimeZones(timeZone).map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="rounded-md bg-primary/5 px-3 py-2 text-xs" aria-live="polite">
        {next.length > 0 ? (
          <>
            <p className="font-medium text-foreground">{t('nextRuns')}</p>
            <ul className="text-muted-foreground">
              {next.map((d) => (
                <li key={d.toISOString()}>{format.format(d)}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-muted-foreground">{t('incomplete')}</p>
        )}
      </div>

      <div className="space-y-2 border-t border-border pt-3">
        <label className={LABEL}>{t('runsFor')}</label>
        <select value={audience.type} onChange={(e) => pickAudience(e.target.value as ScheduleAudience['type'])} className={SELECT} aria-label={t('runsFor')}>
          <option value="tag">{t('audience.tag')}</option>
          <option value="segment">{t('audience.segment')}</option>
          <option value="quiet">{t('audience.quiet')}</option>
        </select>

        {audience.type === 'tag' && <TagMultiSelect tags={tags} value={tagIdsOf(audience)} onChange={(tag_ids) => set({ audience: { type: 'tag', tag_ids } })} />}

        {audience.type === 'segment' && (
          <>
            <select value={audience.segment_id} onChange={(e) => set({ audience: { type: 'segment', segment_id: e.target.value } })} className={SELECT} aria-label={t('audience.segment')}>
              <option value="">{t('pickSegment')}</option>
              {segments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            {segments.length === 0 && <p className="text-[11px] text-muted-foreground">{t('noSegments')}</p>}
          </>
        )}

        {audience.type === 'quiet' && (
          <>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              {t('quietFor')}
              <Input type="number" min={1} max={365} value={audience.quiet_days} onChange={(e) => set({ audience: { ...audience, quiet_days: Math.min(365, Math.max(1, Number(e.target.value) || 1)) } })} className="w-20 bg-muted" />
              {t('days')}
            </label>
            <ChannelChips allowed={['whatsapp', 'web_chat', 'email']} value={triggerChannels(audience)} onChange={(channels) => set({ audience: { ...audience, channels } })} />
            <p className="text-[11px] text-muted-foreground">{t('quietOnce')}</p>
          </>
        )}
        <p className="text-[11px] text-muted-foreground">{t('audienceLimit', { max: MAX_SCHEDULE_CONTACTS })}</p>
      </div>
    </div>
  )
}
