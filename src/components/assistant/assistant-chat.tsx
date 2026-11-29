'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Check, ExternalLink, Loader2, Maximize2, Mic, PanelRight, Plus, Sparkles, Square, Trash2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import { AssistantAvatar } from './avatar'
import { ReplyText } from './format'
import { hasStatus, summarize } from './status'
import { useDictation } from './use-dictation'
import { useAssistantChat, type ChatSummary, type UiMessage, type UiPart } from './use-assistant-chat'

export type AssistantLayout = 'drawer' | 'modal' | 'page'

const SUGGESTIONS_BY_USE_CASE = {
  support: ['suggestSupportAgent', 'suggestSupportAway'],
  sales: ['suggestSalesPipeline', 'suggestSalesFollowup'],
  marketing: ['suggestMarketingBroadcast', 'suggestMarketingSignup'],
  developer: ['suggestDevKey', 'suggestDevWebhook'],
} as const
const GENERIC = ['suggestCreateForm', 'suggestInvite', 'suggestSummary'] as const
type Suggestion = (typeof GENERIC)[number] | (typeof SUGGESTIONS_BY_USE_CASE)[keyof typeof SUGGESTIONS_BY_USE_CASE][number]

/** Starter chips for the workspace's picked use cases (two each), topped up with general ones. */
export function suggestionsFor(useCases: readonly string[] | null | undefined): Suggestion[] {
  const picked = (Object.keys(SUGGESTIONS_BY_USE_CASE) as Array<keyof typeof SUGGESTIONS_BY_USE_CASE>).filter((u) => useCases?.includes(u))
  const own = picked.flatMap((u) => SUGGESTIONS_BY_USE_CASE[u])
  return [...own, ...GENERIC].slice(0, 5)
}

export function AssistantChat({ layout, name, onClose, onToggleLayout, initialPrompt }: {
  layout: AssistantLayout
  name: string
  onClose?: () => void
  onToggleLayout?: () => void
  initialPrompt?: string | null
}) {
  const t = useTranslations('Assistant')
  const locale = useLocale()
  const pathname = usePathname()
  const { profile, useCases } = useAuth()
  const chat = useAssistantChat({ pathname, locale })
  const [input, setInput] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const sent = useRef(false)
  const showHistory = layout !== 'drawer'
  const first = profile?.full_name?.trim().split(/\s+/)[0]

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [chat.messages])
  useEffect(() => { areaRef.current?.focus() }, [])
  useEffect(() => {
    if (initialPrompt && !sent.current) { sent.current = true; void chat.send(initialPrompt) }
  }, [initialPrompt]) // eslint-disable-line react-hooks/exhaustive-deps

  // Dictation fills the box as you speak; what was typed before you started stays in front of it.
  const dictBase = useRef('')
  const dictation = useDictation(locale, (transcript) => setInput(`${dictBase.current}${dictBase.current && transcript ? ' ' : ''}${transcript}`))
  const toggleMic = () => { if (dictation.listening) dictation.stop(); else { dictBase.current = input.trim(); dictation.start() } }

  const submit = () => { const v = input; if (!v.trim() || chat.busy) return; if (dictation.listening) dictation.stop(); setInput(''); void chat.send(v) }
  const credits = chat.credits
  const creditLabel = credits && credits.limit !== null && credits.remaining !== null
    ? t(credits.trial ? 'trialLeft' : 'creditsLeft', { count: Math.max(0, credits.remaining).toLocaleString() }) : null

  return (
    <div className="flex h-full min-h-0 w-full bg-background">
      {showHistory && <History chats={chat.chats} active={chat.conversationId} onNew={chat.reset} onOpen={chat.openChat} onDelete={chat.removeChat} />}
      <section className="flex min-w-0 flex-1 flex-col" aria-label={t('title')}>
        <header className="flex items-center gap-3 border-b px-4 py-3">
          <AssistantAvatar className="size-9" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-tight">{name}</p>
            <p className="truncate text-xs text-muted-foreground">{t('subtitle')}</p>
          </div>
          {creditLabel && (
            <span className="hidden items-center gap-1 rounded-full border border-amber-300/60 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 sm:inline-flex dark:bg-amber-950/30 dark:text-amber-200">
              <Sparkles className="size-3" aria-hidden />{creditLabel}
            </span>
          )}
          {layout === 'drawer' && <Button variant="ghost" size="icon-sm" onClick={chat.reset} aria-label={t('newChat')} title={t('newChat')}><Plus /></Button>}
          {onToggleLayout && (
            <Button variant="ghost" size="icon-sm" onClick={onToggleLayout} aria-label={layout === 'modal' ? t('dock') : t('expand')} title={layout === 'modal' ? t('dock') : t('expand')}>
              {layout === 'modal' ? <PanelRight /> : <Maximize2 />}
            </Button>
          )}
          {onClose && <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t('close')}><X /></Button>}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
            {chat.messages.length === 0 ? (
              <Welcome name={name} first={first} suggestions={suggestionsFor(useCases)} onPick={(k) => void chat.send(t(k))} />
            ) : chat.messages.map((m, i) => (
              <Message key={m.id} m={m} name={name} busy={chat.busy && i === chat.messages.length - 1} onDecide={chat.decide} />
            ))}
            {chat.loadError && <p className="text-sm text-destructive">{t('loadFailed')}</p>}
            <div ref={endRef} />
          </div>
        </div>

        <div className="border-t px-4 pb-3 pt-3">
          <div className="mx-auto w-full max-w-2xl">
            <div className="flex items-end gap-2 rounded-2xl border bg-card px-3 py-2 shadow-sm focus-within:ring-2 focus-within:ring-ring/40">
              <textarea
                ref={areaRef} value={input} rows={1} maxLength={4000}
                onChange={(e) => { setInput(e.target.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, 160)}px` }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }}
                placeholder={t('askPlaceholder', { name })}
                className="max-h-40 min-h-7 flex-1 resize-none bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground"
              />
              {dictation.supported && (
                <Button type="button" variant={dictation.listening ? 'destructive' : 'ghost'} size="icon-sm" onClick={toggleMic} aria-pressed={dictation.listening} aria-label={dictation.listening ? t('micStop') : t('mic')} title={dictation.listening ? t('micStop') : t('mic')}>
                  {dictation.listening ? <Square className="animate-pulse" /> : <Mic />}
                </Button>
              )}
              <Button size="icon-sm" onClick={submit} disabled={!input.trim() || chat.busy} aria-label={t('send')}>
                {chat.busy ? <Loader2 className="animate-spin" /> : <ArrowUp />}
              </Button>
            </div>
            <p className="mt-1.5 text-center text-[11px] text-muted-foreground">{t('poweredBy')}</p>
          </div>
        </div>
      </section>
    </div>
  )
}

function Welcome({ name, first, suggestions, onPick }: { name: string; first?: string; suggestions: Suggestion[]; onPick: (k: Suggestion) => void }) {
  const t = useTranslations('Assistant')
  return (
    <div className="flex flex-col items-center gap-3 pt-6 text-center">
      <AssistantAvatar className="size-20 shadow-md" alt={name} />
      <h2 className="text-xl font-semibold">{first ? t('greetingNamed', { user: first }) : t('greeting')}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{t('intro')}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        {suggestions.map((k) => (
          <button key={k} type="button" onClick={() => onPick(k)} className="rounded-full border bg-card px-3 py-1.5 text-sm transition-colors hover:bg-muted">{t(k)}</button>
        ))}
      </div>
    </div>
  )
}

function Message({ m, name, busy, onDecide }: { m: UiMessage; name: string; busy: boolean; onDecide: (id: string, approve: boolean) => void }) {
  const t = useTranslations('Assistant')
  if (m.role === 'user') {
    return <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground">{m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')}</div>
  }
  return (
    <div className="flex items-start gap-2.5">
      <AssistantAvatar className="mt-0.5 size-7" />
      <div className="min-w-0 flex-1 space-y-2 text-sm">
        {m.parts.map((p, i) => <Part key={i} p={p} name={name} onDecide={onDecide} />)}
        {busy && (
          <p className="flex items-center gap-1.5 text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />{t('working')}</p>
        )}
        {!busy && <StatusLine parts={m.parts} />}
      </div>
    </div>
  )
}

/** "3 done · 1 waiting for your Approve": counted from what the tools really did, so it is right even if the text is not. */
function StatusLine({ parts }: { parts: UiPart[] }) {
  const t = useTranslations('Assistant')
  const c = summarize(parts)
  if (!hasStatus(c)) return null
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs font-medium" aria-label={t('statusLabel')}>
      {c.done > 0 && <span className="text-emerald-700 dark:text-emerald-400">✓ {t('statusDone', { count: c.done })}</span>}
      {c.verified > 0 && <span className="text-muted-foreground">{t('statusVerified', { count: c.verified })}</span>}
      {c.waiting > 0 && <span className="text-amber-700 dark:text-amber-400">⏳ {t('statusWaiting', { count: c.waiting })}</span>}
      {c.failed > 0 && <span className="text-destructive">✗ {t('statusFailed', { count: c.failed })}</span>}
    </p>
  )
}

function Part({ p, name, onDecide }: { p: UiPart; name: string; onDecide: (id: string, approve: boolean) => void }) {
  const t = useTranslations('Assistant')
  if (p.type === 'text') return <div className="rounded-2xl rounded-tl-md bg-muted/60 px-3.5 py-2"><ReplyText text={p.text} /></div>
  if (p.type === 'tool') {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {p.state === 'running' ? <Loader2 className="size-3.5 animate-spin" /> : p.state === 'done' ? <Check className="size-3.5 text-emerald-600" /> : <X className="size-3.5 text-destructive" />}
        <span className={cn(p.state === 'failed' && 'text-destructive')}>{p.state === 'failed' ? `${t('stepFailed')}: ${p.label}` : p.label}</span>
        {p.state === 'done' && p.verified === true && <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400"><Check className="size-3" />{t('verifiedTick')}</span>}
        {p.link && p.state === 'done' && <Link href={p.link} className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline">{t('open')}<ExternalLink className="size-3" /></Link>}
      </div>
    )
  }
  if (p.type === 'approval') {
    return (
      <div className="rounded-xl border bg-card p-3">
        <p className="text-xs font-medium text-muted-foreground">{t('approvalTitle', { name })}</p>
        <p className="mt-1 text-sm font-medium">{p.summary}</p>
        {p.state === 'pending' || p.state === 'running' ? (
          <div className="mt-2.5 flex gap-2">
            <Button size="sm" disabled={p.state === 'running'} onClick={() => onDecide(p.id, true)}>{p.state === 'running' ? t('approving') : t('approve')}</Button>
            <Button size="sm" variant="outline" disabled={p.state === 'running'} onClick={() => onDecide(p.id, false)}>{t('cancel')}</Button>
          </div>
        ) : (
          <p className={cn('mt-2 flex items-center gap-1.5 text-xs font-medium', p.state === 'done' ? 'text-emerald-700 dark:text-emerald-400' : p.state === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>
            {p.state === 'done' ? <Check className="size-3.5" /> : p.state === 'failed' ? <X className="size-3.5" /> : null}
            {p.state === 'done' ? `${t('approved')}${p.verified === true ? ` · ${t('verifiedTick')}` : ''}` : p.state === 'cancelled' ? t('cancelled') : `${t('failed')}${p.message ? `: ${p.message}` : ''}`}
            {p.state === 'done' && p.link && <Link href={p.link} className="ml-1 inline-flex items-center gap-0.5 text-primary hover:underline">{t('open')}<ExternalLink className="size-3" /></Link>}
          </p>
        )}
      </div>
    )
  }
  if (p.kind === 'upgrade') {
    return (
      <div className="rounded-xl border border-amber-300/60 bg-amber-50 p-3 dark:bg-amber-950/20">
        <p className="text-sm font-medium">{t('upgradeTitle')}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{t('upgradeBody', { name })}</p>
        <Button size="sm" className="mt-2" render={<Link href="/settings?tab=billing" />}>{t('upgrade')}</Button>
      </div>
    )
  }
  return <p className="text-sm text-destructive">{p.message || t('error')}</p>
}

function History({ chats, active, onNew, onOpen, onDelete }: { chats: ChatSummary[]; active: string | null; onNew: () => void; onOpen: (id: string) => void; onDelete: (id: string) => void }) {
  const t = useTranslations('Assistant')
  const groups = useMemo(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0)
    return [
      { label: t('today'), items: chats.filter((c) => new Date(c.updated_at) >= start) },
      { label: t('earlier'), items: chats.filter((c) => new Date(c.updated_at) < start) },
    ].filter((g) => g.items.length)
  }, [chats, t])
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r bg-muted/30 md:flex">
      <div className="p-3"><Button variant="outline" className="w-full" onClick={onNew}><Plus />{t('newChat')}</Button></div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label={t('history')}>
        {groups.length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">{t('noHistory')}</p>}
        {groups.map((g) => (
          <div key={g.label} className="mb-2">
            <p className="px-2 py-1 text-xs font-medium text-muted-foreground">{g.label}</p>
            {g.items.map((c) => (
              <div key={c.id} className={cn('group flex items-center rounded-lg hover:bg-muted', active === c.id && 'bg-muted')}>
                <button type="button" onClick={() => onOpen(c.id)} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-sm">{c.title || '…'}</button>
                <button type="button" onClick={() => onDelete(c.id)} aria-label={t('delete')} className="mr-1 hidden rounded p-1 text-muted-foreground hover:text-destructive group-hover:block"><Trash2 className="size-3.5" /></button>
              </div>
            ))}
          </div>
        ))}
      </nav>
    </aside>
  )
}
