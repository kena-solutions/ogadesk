'use client'

// The Integrations catalog (/integrations): category tabs with counts, one card per integration with its logo
// and connection state, and for Channels an "Add account" tile plus the connected channel accounts.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2, MoreVertical, PlusCircle, RefreshCw, Settings2, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ConnectWhatsAppDialog } from '@/components/settings/whatsapp-embedded-signup'
import { EmailDomainPanel } from '@/components/settings/email-domain-panel'
import { DisconnectWhatsAppDialog, type DisconnectTarget } from '@/components/settings/disconnect-whatsapp-dialog'
import { invalidateWhatsAppConnections } from '@/hooks/use-whatsapp-connections'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api, type Integration, type Usage } from '@/components/settings/integrations-panel'
import { useAuth } from '@/hooks/use-auth'
import { isChannelId } from '@/lib/channels/registry'
import { isFeatureEnabled } from '@/lib/features/use-cases'
import { cn } from '@/lib/utils'
import { CATALOG, CATEGORIES, catalogItem, countsByCategory, type CatalogCategory, type CatalogItem } from '@/lib/integrations/catalog'
import { BrandLogo, LogoTile } from './brand-logo'
import { UsageTag } from './limit-gate'

export interface WhatsAppConnection {
  id: string
  label: string | null
  verified_name: string | null
  display_phone_number: string | null
  status: string | null
}

export interface Summary {
  liveChats: { id: string; name: string; status: string; mode: 'live_chat' | 'whatsapp' }[]
  apiKeys: number
  webhooks: number
  calendar?: boolean
  payments?: boolean
  emailDomains?: { id: string; domain: string; ready: boolean; suspended?: boolean; problem?: string | null }[]
}
export const EMPTY_SUMMARY: Summary = { liveChats: [], apiKeys: 0, webhooks: 0 }

export type ItemState = 'connected' | 'attention' | 'paused' | 'not_connected' | 'coming_soon' | 'none'

/** Connection state of one catalog entry, from the workspace's integrations and WhatsApp numbers. */
export function itemState(item: CatalogItem, integrations: Integration[], whatsapp: WhatsAppConnection[], summary: Summary = EMPTY_SUMMARY): ItemState {
  if (item.status === 'coming_soon') return 'coming_soon'
  if (item.id === 'whatsapp') return whatsapp.length > 0 ? 'connected' : 'not_connected'
  if (item.id === 'web_chat') return summary.liveChats.some((c) => c.status === 'active' && c.mode === 'live_chat') ? 'connected' : 'not_connected'
  if (item.id === 'email') return summary.emailDomains?.length ? 'connected' : 'not_connected'
  if (item.id === 'webhooks') return summary.webhooks > 0 ? 'connected' : 'not_connected'
  if (item.id === 'api_keys') return summary.apiKeys > 0 ? 'connected' : 'not_connected'
  if (!item.kind) return 'none'
  const rows = integrations.filter((i) => (i.kind as string) === item.kind)
  if (rows.length === 0) return 'not_connected'
  if (rows.some((r) => r.status === 'connected')) return 'connected'
  if (rows.every((r) => r.status === 'disabled')) return 'paused'
  return 'attention'
}

export function StatusPill({ state }: { state: ItemState }) {
  const t = useTranslations('Integrations.status')
  if (state === 'none') return null
  const label = { connected: t('connected'), attention: t('attention'), paused: t('paused'), not_connected: t('notConnected'), coming_soon: t('comingSoon') }[state]
  const tone =
    state === 'connected'
      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
      : state === 'attention'
        ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
        : 'bg-muted text-muted-foreground'
  const dot = state === 'connected' ? 'bg-emerald-500' : state === 'attention' ? 'bg-red-500' : 'bg-muted-foreground/60'
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium', tone)}>
      <span className={cn('size-1.5 rounded-full', dot)} />
      {label}
    </span>
  )
}

function CatalogCard({ item, state }: { item: CatalogItem; state: ItemState }) {
  const t = useTranslations('Integrations')
  const action = state === 'coming_soon' ? null : state === 'connected' || state === 'attention' || state === 'paused' ? t('manage') : state === 'none' ? t('open') : t('connect')
  return (
    <Link
      href={`/integrations/${item.id}`}
      className={cn(
        'bg-card hover:border-primary/40 group flex flex-col gap-3 rounded-2xl border p-5 shadow-xs transition hover:shadow-sm',
        state === 'coming_soon' && 'opacity-80',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <LogoTile item={item} />
        <StatusPill state={state} />
      </div>
      <div className="min-w-0">
        <h3 className="truncate text-base font-semibold">{item.name}</h3>
        <span className="bg-muted text-muted-foreground mt-1 inline-block rounded-md px-2 py-0.5 text-[11px]">{t(`categoryLabel.${item.category}`)}</span>
      </div>
      <p className="text-muted-foreground line-clamp-2 min-h-10 text-sm">{t(`catalog.${item.id}.description`)}</p>
      <div className="mt-auto flex items-center justify-between border-t pt-3 text-sm">
        <span className="text-muted-foreground">{state === 'connected' ? t('status.connected') : state === 'coming_soon' ? t('status.comingSoon') : state === 'none' ? '' : t('status.notConnected')}</span>
        {action ? <span className="text-primary font-medium group-hover:underline">{action}</span> : null}
      </div>
    </Link>
  )
}

function ChannelAccountCard({ item, title, subtitle, problem, manageHref, manageLabel, onOpen, actions, onRemove, removeLabel }: { item: CatalogItem; title: string; subtitle: string; problem?: string | null; manageHref: string; manageLabel?: string; /** Open a popup instead of going to manageHref. */ onOpen?: () => void; actions?: { label: string; icon: ReactNode; onClick: () => void }[]; onRemove?: () => void; removeLabel?: string }) {
  const t = useTranslations('Integrations')
  return (
    <div className="bg-card hover:border-primary/40 relative flex flex-col items-center gap-2 rounded-2xl border p-5 pt-8 text-center shadow-xs transition">
      {onOpen ? (
        <button type="button" onClick={onOpen} aria-label={title} className="absolute inset-0 cursor-pointer rounded-2xl" />
      ) : (
        <Link href={manageHref} aria-label={title} className="absolute inset-0 rounded-2xl" />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" className="absolute top-2 right-2 z-10" aria-label={title} />}>
          <MoreVertical className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem {...(onOpen ? { onClick: onOpen } : { render: <Link href={manageHref} /> })}>
            <Settings2 className="size-4" />
            {manageLabel ?? t('channelMenu.manage')}
          </DropdownMenuItem>
          {actions?.map((a) => (
            <DropdownMenuItem key={a.label} onClick={a.onClick}>
              {a.icon}
              {a.label}
            </DropdownMenuItem>
          ))}
          {onRemove ? (
            <DropdownMenuItem onClick={onRemove} className="text-destructive focus:text-destructive">
              <Trash2 className="size-4" />
              {removeLabel ?? t('channelMenu.remove')}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <LogoTile item={item} size="lg" />
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="text-muted-foreground text-sm">{subtitle}</p>
      {problem ? <p className="text-destructive line-clamp-3 text-xs">{problem}</p> : null}
    </div>
  )
}

function TabBar({ tabs, tab, counts, onPick }: { tabs: readonly CatalogCategory[]; tab: CatalogCategory; counts: Record<CatalogCategory, number>; onPick?: (c: CatalogCategory) => void }) {
  const t = useTranslations('Integrations')
  return (
    <div role="tablist" className="bg-muted/60 flex gap-1 overflow-x-auto rounded-xl p-1.5">
      {tabs.map((c) => (
        <button
          key={c}
          type="button"
          role="tab"
          aria-selected={tab === c}
          onClick={() => onPick?.(c)}
          className={cn(
            'flex shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition',
            tab === c ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {t(`tabs.${c}`)}
          <span className="text-muted-foreground/70 text-xs">{counts[c]}</span>
        </button>
      ))}
    </div>
  )
}

/** No tab names or counts until the real (filtered) ones are known, so they never flash and then change. */
function TabBarSkeleton() {
  return <div className="bg-muted/40 h-12 animate-pulse rounded-xl" aria-hidden="true" />
}

function CardSkeletons() {
  // Neutral placeholders only: the real "Add account" tile appears once the data has loaded, in the first cell.
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="bg-muted/40 min-h-56 animate-pulse rounded-2xl border" />
      ))}
    </div>
  )
}

/** What shows before the profile and data have loaded: the real tab bar (static counts) and card placeholders. */
export function CatalogShell() {
  const t = useTranslations('Integrations')
  return (
    <section className="space-y-6">
      <p className="text-muted-foreground max-w-2xl text-sm">{t('description')}</p>
      <TabBarSkeleton />
      <CardSkeletons />
    </section>
  )
}

// What the catalog showed last, so coming back from an integration's page lands on the same tab at once (no skeleton,
// no jump to the first tab); fresh data is still fetched in the background.
let lastTab: CatalogCategory | null = null
let lastData: { integrations: Integration[]; whatsapp: WhatsAppConnection[]; summary: Summary; live: Record<string, boolean>; usage: Usage | null } | null = null

/** An integration's page calls this so "Back" returns to its category when the catalog was not open before. */
export function rememberCatalogTab(category: CatalogCategory) {
  lastTab ??= category
}

export function CatalogPage() {
  const t = useTranslations('Integrations')
  const tg = useTranslations('Settings.integrations.google')
  const [picked, setPicked] = useState<CatalogCategory>(() => lastTab ?? 'channels')
  const [integrations, setIntegrations] = useState<Integration[]>(() => lastData?.integrations ?? [])
  const [whatsapp, setWhatsapp] = useState<WhatsAppConnection[]>(() => lastData?.whatsapp ?? [])
  const [loading, setLoading] = useState(() => !lastData)
  const [picker, setPicker] = useState(false)
  const [connectWhatsApp, setConnectWhatsApp] = useState(false)
  const [connectEmail, setConnectEmail] = useState(false)
  const { canEditSettings } = useAuth()
  const te = useTranslations('Settings.emailDomain')
  const [removingNumber, setRemovingNumber] = useState<DisconnectTarget | null>(null)
  const [deletingChat, setDeletingChat] = useState<{ id: string; name: string } | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  async function deleteChat() {
    if (!deletingChat) return
    setDeleteBusy(true)
    try {
      // The API archives first; a second call with ?permanent=1 removes it for good.
      const first = await fetch(`/api/forms/${deletingChat.id}`, { method: 'DELETE' })
      const second = first.ok ? await fetch(`/api/forms/${deletingChat.id}?permanent=1`, { method: 'DELETE' }) : first
      if (!second.ok) throw new Error('failed')
      toast.success(t('removeChat.done'))
      setDeletingChat(null)
      await load()
    } catch {
      toast.error(t('removeChat.failed'))
    } finally {
      setDeleteBusy(false)
    }
  }
  const [summary, setSummary] = useState<Summary>(() => lastData?.summary ?? EMPTY_SUMMARY)
  const [live, setLive] = useState<Record<string, boolean>>(() => lastData?.live ?? {})
  const [usage, setUsage] = useState<Usage | null>(() => lastData?.usage ?? null)

  const load = useCallback(async () => {
    const [ints, wa, sum] = await Promise.allSettled([
      api<{ integrations: Integration[]; live?: Record<string, boolean>; usage?: Usage }>('/api/integrations'),
      api<{ connections: WhatsAppConnection[] }>('/api/whatsapp/connections'),
      api<Summary>('/api/integrations/summary'),
    ])
    if (sum.status === 'fulfilled') setSummary(sum.value)
    if (ints.status === 'fulfilled') {
      setIntegrations(ints.value.integrations)
      setLive(ints.value.live ?? {})
      setUsage(ints.value.usage ?? null)
    }
    if (wa.status === 'fulfilled') setWhatsapp(wa.value.connections)
    if (ints.status === 'fulfilled') {
      lastData = {
        integrations: ints.value.integrations,
        live: ints.value.live ?? {},
        usage: ints.value.usage ?? null,
        summary: sum.status === 'fulfilled' ? sum.value : EMPTY_SUMMARY,
        whatsapp: wa.status === 'fulfilled' ? wa.value.connections : [],
      }
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Google redirects back to /integrations?google=… after the consent screen.
  useEffect(() => {
    const g = new URLSearchParams(window.location.search).get('google')
    if (!g) return
    const ok = g === 'connected' || g === 'reconnected'
    ;(ok ? toast.success : toast.error)(tg(g))
    const u = new URL(window.location.href)
    u.searchParams.delete('google')
    window.history.replaceState(null, '', u.toString())
  }, [tg])

  async function emailAction(path: string, init: RequestInit) {
    const res = await fetch(path, init).catch(() => null)
    const body = (await res?.json().catch(() => null)) as { domain?: { sending_allowed: boolean }; error?: string } | null
    if (!res?.ok || !body) {
      const code = (['not_configured', 'unavailable'] as const).find((c) => c === body?.error) ?? 'provider'
      toast.error(te(`errors.${code}`))
      return null
    }
    await load()
    return body
  }

  async function checkEmail(id: string) {
    const body = await emailAction('/api/account/email-domain/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    if (body?.domain) toast[body.domain.sending_allowed ? 'success' : 'message'](te(body.domain.sending_allowed ? 'verified' : 'stillPending'))
  }

  async function removeEmail(id: string, domain: string) {
    if (window.confirm(te('confirmRemove', { domain }))) await emailAction(`/api/account/email-domain?id=${id}`, { method: 'DELETE' })
  }

  const { useCases, channels, profileLoading } = useAuth()
  // `live` is the platform admin's switch per integration (console → Integrations); missing = shown.
  // A channel tile shows when the workspace sees that channel (which covers the admin's switch and the plan).
  const visible = useMemo(
    () =>
      CATALOG.filter((i) => {
        if (isChannelId(i.id)) return channels ? channels.includes(i.id) : i.id !== 'email'
        return live[i.id] !== false && isFeatureEnabled(i.feature, useCases)
      }),
    [useCases, channels, live],
  )
  const counts = useMemo(() => countsByCategory(visible), [visible])
  // A category with nothing in it is not shown; if the picked one empties out (admin switched things off), fall back.
  const tabs = CATEGORIES.filter((c) => c === 'all' || counts[c] > 0)
  const tab = tabs.includes(picked) ? picked : (tabs[0] ?? 'all')
  const setTab = (c: CatalogCategory) => {
    lastTab = c
    setPicked(c)
  }
  const items = tab === 'all' ? visible : visible.filter((i) => i.category === tab)
  const whatsappItem = catalogItem('whatsapp')!
  const webChatItem = catalogItem('web_chat')!
  const emailItem = catalogItem('email')!

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        {/* The top bar already shows the page title, so no second "Integrations" heading here. */}
        <p className="text-muted-foreground max-w-2xl text-sm">{t('description')}</p>
        <div className="flex flex-wrap items-center gap-3">
          {loading ? null : <UsageTag usage={usage} />}
          <Button variant="outline" render={<a href="mailto:support@ogadesk.com?subject=Integration%20request" />} className="uppercase tracking-wide">
            {t('request')}
          </Button>
        </div>
      </header>

      {loading || profileLoading ? <TabBarSkeleton /> : <TabBar tabs={tabs} tab={tab} counts={counts} onPick={setTab} />}

      {loading || profileLoading ? (
        <CardSkeletons />
      ) : tab === 'channels' ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <button
            type="button"
            onClick={() => setPicker(true)}
            className="border-primary/60 text-primary hover:bg-primary/5 flex min-h-56 flex-col items-center justify-center gap-3 rounded-2xl border bg-transparent text-lg transition"
          >
            <PlusCircle className="size-8" />
            {t('addAccount')}
          </button>
          {whatsapp.map((w) => (
            <ChannelAccountCard
              key={w.id}
              item={whatsappItem}
              title={w.label || w.verified_name || 'WhatsApp'}
              subtitle={`WhatsApp${w.display_phone_number ? ` · ${w.display_phone_number}` : ''}`}
              manageHref="/settings?tab=whatsapp"
              onRemove={canEditSettings ? () => setRemovingNumber({ id: w.id, name: w.label || w.verified_name || w.display_phone_number || 'WhatsApp', phone: w.display_phone_number }) : undefined}
            />
          ))}
          {(visible.some((i) => i.id === 'email') ? (summary.emailDomains ?? []) : []).map((d) => (
            <ChannelAccountCard
              key={d.id}
              item={emailItem}
              title={d.domain}
              subtitle={`${emailItem.name} · ${te(d.suspended ? 'status.suspended' : d.ready ? 'status.ready' : 'status.pending')}`}
              problem={d.problem}
              manageHref="/settings?tab=email"
              manageLabel={t('channelMenu.manageEmail')}
              onOpen={() => setConnectEmail(true)}
              actions={canEditSettings && !d.ready ? [{ label: te('verify'), icon: <RefreshCw className="size-4" />, onClick: () => void checkEmail(d.id) }] : undefined}
              removeLabel={t('channelMenu.removeEmail')}
              onRemove={canEditSettings ? () => void removeEmail(d.id, d.domain) : undefined}
            />
          ))}
          {summary.liveChats.length === 0 ? (
            !visible.some((i) => i.id === 'web_chat') ? null :
            <ChannelAccountCard item={webChatItem} title={t('webChatCard.title')} subtitle={t('webChatCard.setUp')} manageHref="/forms?new=1&kind=support" manageLabel={t('webChatCard.manage')} />
          ) : (
            summary.liveChats.map((c) => (
              <ChannelAccountCard
                key={c.id}
                item={webChatItem}
                title={c.name}
                subtitle={t(c.mode === 'whatsapp' ? 'webChatCard.whatsappSubtitle' : 'webChatCard.liveSubtitle', { status: t(`webChatCard.${c.status === 'active' ? 'active' : c.status === 'paused' ? 'paused' : 'draft'}`) })}
                manageHref={`/forms/${c.id}`}
                manageLabel={t(c.mode === 'whatsapp' ? 'channelMenu.manageForm' : 'channelMenu.manageChat')}
                onRemove={canEditSettings ? () => setDeletingChat({ id: c.id, name: c.name }) : undefined}
              />
            ))
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <CatalogCard key={item.id} item={item} state={itemState(item, integrations, whatsapp, summary)} />
          ))}
        </div>
      )}

      <Dialog open={picker} onOpenChange={setPicker}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('addAccountTitle')}</DialogTitle>
            <DialogDescription>{t('addAccountBody')}</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1">
            {visible.filter((i) => i.category === 'channels').map((item) => {
              const soon = item.status === 'coming_soon'
              const row = (
                <>
                  <BrandLogo item={item} className="size-7" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{item.name}</span>
                    <span className="text-muted-foreground block text-xs">{t(`channelHelp.${item.id}`)}</span>
                  </span>
                  {soon ? <span className="text-muted-foreground text-xs">{t('status.comingSoon')}</span> : null}
                </>
              )
              return (
                <li key={item.id}>
                  {soon ? (
                    <div className="flex items-center gap-3 rounded-lg p-3 opacity-60">{row}</div>
                  ) : item.id === 'whatsapp' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPicker(false)
                        setConnectWhatsApp(true)
                      }}
                      className="hover:bg-muted flex w-full items-center gap-3 rounded-lg p-3 text-left"
                    >
                      {row}
                    </button>
                  ) : item.id === 'email' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPicker(false)
                        setConnectEmail(true)
                      }}
                      className="hover:bg-muted flex w-full items-center gap-3 rounded-lg p-3 text-left"
                    >
                      {row}
                    </button>
                  ) : (
                    <Link href={item.id === 'web_chat' ? '/forms?new=1&kind=support' : (item.href ?? `/integrations/${item.id}`)} className="hover:bg-muted flex items-center gap-3 rounded-lg p-3">
                      {row}
                    </Link>
                  )}
                </li>
              )
            })}
          </ul>
        </DialogContent>
      </Dialog>

      <DisconnectWhatsAppDialog
        target={removingNumber}
        onClose={() => setRemovingNumber(null)}
        onRemoved={() => {
          setRemovingNumber(null)
          invalidateWhatsAppConnections()
          void load()
        }}
      />

      <Dialog open={deletingChat !== null} onOpenChange={(o) => !o && !deleteBusy && setDeletingChat(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('removeChat.title', { name: deletingChat?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('removeChat.body')}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={deleteBusy} onClick={() => setDeletingChat(null)}>
              {t('removeChat.cancel')}
            </Button>
            <Button variant="destructive" disabled={deleteBusy} onClick={() => void deleteChat()}>
              {deleteBusy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              {t('removeChat.confirm')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={connectEmail}
        onOpenChange={(open) => {
          setConnectEmail(open)
          if (!open) void load()
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{emailItem.name}</DialogTitle>
          </DialogHeader>
          <EmailDomainPanel bare />
        </DialogContent>
      </Dialog>

      <ConnectWhatsAppDialog open={connectWhatsApp} onOpenChange={setConnectWhatsApp} onConnected={() => void load()} />
    </section>
  )
}
