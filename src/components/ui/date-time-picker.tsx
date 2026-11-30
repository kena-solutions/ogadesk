'use client'

// One date / date-time picker for the whole app (replaces the native datetime-local and date inputs): a month grid and,
// in 'datetime' mode, a scrollable list of times. Values are wall-clock text: 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:mm'
// (see src/lib/datetime-picker.ts), so callers keep their own time-zone conversion.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { addMonths, dateText, monthCells, parseValue, timeSlots, timeText, weekdayOf } from '@/lib/datetime-picker'

export interface DateTimePickerProps {
  value: string
  onChange: (value: string) => void
  mode?: 'datetime' | 'date'
  disabled?: boolean
  /** Earliest allowed value in the same format (days and, in datetime mode, times before it are disabled). */
  min?: string
  /** Minutes between listed times (datetime mode). */
  minuteStep?: number
  id?: string
  placeholder?: string
  className?: string
  'aria-label'?: string
}

export function DateTimePicker({ value, onChange, mode = 'datetime', disabled, min, minuteStep = 15, id, placeholder, className, 'aria-label': ariaLabel }: DateTimePickerProps) {
  const t = useTranslations('DateTimePicker')
  const locale = useLocale()
  const parsed = parseValue(value)
  const bound = parseValue(min)
  const [open, setOpen] = useState(false)
  const today = useMemo(() => {
    const n = new Date()
    return { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() }
  }, [])
  const [view, setView] = useState<{ y: number; m: number }>({ y: (parsed ?? today).y, m: (parsed ?? today).m })
  const slots = useMemo(() => timeSlots(minuteStep), [minuteStep])
  const selectedTime = parsed && parsed.h != null ? timeText(parsed.h, parsed.mi ?? 0) : null
  const selectedRef = useRef<HTMLButtonElement | null>(null)

  const fmtDate = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }), [locale])
  const fmtMonth = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }), [locale])
  const fmtTime = useMemo(() => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }), [locale])
  const fmtWeekday = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }), [locale])
  const utc = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(Date.UTC(y, m - 1, d, h, mi))

  const label = parsed
    ? `${fmtDate.format(utc(parsed.y, parsed.m, parsed.d))}${mode === 'datetime' && parsed.h != null ? ` · ${fmtTime.format(utc(parsed.y, parsed.m, parsed.d, parsed.h, parsed.mi ?? 0))}` : ''}`
    : (placeholder ?? t('placeholder'))

  // Open on the selected month, and scroll the time list to the selected time.
  useEffect(() => {
    if (!open) return
    selectedRef.current?.scrollIntoView({ block: 'center' })
  }, [open])

  const dayDisabled = (d: number) => !!bound && dateText(view.y, view.m, d) < dateText(bound.y, bound.m, bound.d)
  const timeDisabled = (time: string) => {
    if (!bound || bound.h == null || !parsed) return false
    return dateText(parsed.y, parsed.m, parsed.d) === dateText(bound.y, bound.m, bound.d) && time < timeText(bound.h, bound.mi ?? 0)
  }

  const pickDay = (d: number) => {
    const ds = dateText(view.y, view.m, d)
    if (mode === 'date') {
      onChange(ds)
      setOpen(false)
      return
    }
    // Keep the chosen time when there is one; otherwise 09:00 (or the earliest allowed time that day).
    let time = selectedTime ?? '09:00'
    if (bound && bound.h != null && ds === dateText(bound.y, bound.m, bound.d) && time < timeText(bound.h, bound.mi ?? 0)) {
      const first = slots.find((s) => s >= timeText(bound.h as number, bound.mi ?? 0))
      time = first ?? time
    }
    onChange(`${ds}T${time}`)
  }
  const pickTime = (time: string) => {
    if (!parsed) return
    onChange(`${dateText(parsed.y, parsed.m, parsed.d)}T${time}`)
    setOpen(false)
  }

  const cells = monthCells(view.y, view.m, 0)
  const isSelected = (d: number) => !!parsed && parsed.y === view.y && parsed.m === view.m && parsed.d === d
  const isToday = (d: number) => today.y === view.y && today.m === view.m && today.d === d

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            aria-label={ariaLabel}
            className={cn('h-9 w-full justify-start gap-2 px-3 font-normal', !parsed && 'text-muted-foreground', className)}
          />
        }
      >
        <CalendarDays className="size-4 shrink-0" />
        <span className="truncate">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className={cn('w-auto max-w-[calc(100vw-2rem)] flex-row gap-3 p-3', mode === 'date' && 'flex-col')}>
        <div className="w-64">
          <div className="mb-2 flex items-center justify-between">
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t('previous')} onClick={() => setView((v) => addMonths(v.y, v.m, -1))}>
              <ChevronLeft className="size-4" />
            </Button>
            <span className="text-sm font-medium capitalize">{fmtMonth.format(utc(view.y, view.m, 1))}</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t('next')} onClick={() => setView((v) => addMonths(v.y, v.m, 1))}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
          <div className="text-muted-foreground mb-1 grid grid-cols-7 text-center text-[11px]">
            {[0, 1, 2, 3, 4, 5, 6].map((w) => (
              <span key={w}>{fmtWeekday.format(utc(2023, 1, 1 + w))}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5" role="grid">
            {cells.map((d, i) =>
              d === null ? (
                <span key={`b${i}`} />
              ) : (
                <button
                  key={d}
                  type="button"
                  disabled={dayDisabled(d)}
                  aria-label={fmtDate.format(utc(view.y, view.m, d))}
                  aria-pressed={isSelected(d)}
                  onClick={() => pickDay(d)}
                  className={cn(
                    'hover:bg-muted size-8 rounded-md text-sm transition disabled:pointer-events-none disabled:opacity-30',
                    isToday(d) && 'ring-primary/50 ring-1',
                    isSelected(d) && 'bg-primary text-primary-foreground hover:bg-primary',
                    weekdayOf(view.y, view.m, d) === 0 && !isSelected(d) && 'text-muted-foreground',
                  )}
                >
                  {d}
                </button>
              ),
            )}
          </div>
          <div className="mt-2 flex justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setView({ y: today.y, m: today.m })
                if (mode === 'date') {
                  onChange(dateText(today.y, today.m, today.d))
                  setOpen(false)
                }
              }}
            >
              {t('today')}
            </Button>
            {value ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onChange('')
                  setOpen(false)
                }}
              >
                {t('clear')}
              </Button>
            ) : null}
          </div>
        </div>
        {mode === 'datetime' ? (
          <div className="border-border max-h-72 w-24 shrink-0 overflow-y-auto border-l pl-2" role="listbox" aria-label={t('time')}>
            {slots.map((s) => {
              const [h, mi] = s.split(':').map(Number)
              const sel = s === selectedTime
              return (
                <button
                  key={s}
                  ref={sel ? selectedRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={sel}
                  disabled={!parsed || timeDisabled(s)}
                  onClick={() => pickTime(s)}
                  className={cn('hover:bg-muted block w-full rounded-md px-2 py-1 text-left text-sm tabular-nums disabled:pointer-events-none disabled:opacity-30', sel && 'bg-primary text-primary-foreground hover:bg-primary')}
                >
                  {fmtTime.format(utc(2023, 1, 1, h, mi))}
                </button>
              )
            })}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
