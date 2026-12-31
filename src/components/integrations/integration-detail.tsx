'use client';

// One integration's page (/integrations/[id]): header with logo and state, a Connect card (the sign-in / key form
// for a connectable one, the connected accounts with their tools, or a roadmap note), Connection status, a Setup
// guide and the recent delivery log (AI tool calls through this integration).

import { GoogleCalendarsPanel } from '@/components/integrations/google-calendars-panel';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ChevronRight, ExternalLink, Loader2, Plus, RefreshCw } from 'lucide-react';

import { DeliveryDetailDialog } from '@/components/integrations/delivery-detail-dialog';
import { Button } from '@/components/ui/button';
import {
  api,
  AddDialog,
  IntegrationCard,
  enabledToolCount,
  type Call,
  type Integration,
  type Usage,
} from '@/components/settings/integrations-panel';
import { catalogItem, type CatalogItem } from '@/lib/integrations/catalog';
import { AdsConnection, type AdsReport } from './ads-connection';
import { ConversionsConnection } from './conversions-connection';
import { GoogleContactsConnection } from './google-contacts-connection';
import { isFull, LimitNotice } from './limit-gate';
import { DisconnectButton } from './disconnect-button';
import { CredentialsPanel, type KeyStatus } from './credentials-panel';
import { LogoTile } from './brand-logo';
import {
  EMPTY_SUMMARY,
  rememberCatalogTab,
  itemState,
  StatusPill,
  type Summary,
  type WhatsAppConnection,
} from './catalog-page';
import { HeaderBack } from '@/components/layout/header-back';
import { RequireRole } from '@/components/auth/require-role';
import { useAuth } from '@/hooks/use-auth';
import { isFeatureEnabled } from '@/lib/features/use-cases';

interface ListResponse {
  integrations: Integration[];
  usage: Usage;
  live?: Record<string, boolean>
  keys?: Record<string, KeyStatus>;
  platform?: {
    google_calendar?: boolean;
    google_contacts?: boolean;
    meta_ads?: boolean;
    tiktok_ads?: boolean;
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SINGLE_KINDS: string[] = ['google_calendar', 'google_contacts', 'paystack', 'meta_ads', 'tiktok_ads', 'meta_conversions', 'tiktok_conversions'];
const fmt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

function Panel({
  title,
  children,
  bare = false,
}: {
  title?: string;
  children: React.ReactNode;
  /** The content already is a card (Google Calendar's account card): no second box around it. */
  bare?: boolean;
}) {
  if (bare) return <>{children}</>;
  return (
    <section className="bg-card rounded-2xl border p-6 shadow-xs">
      {title ? <h2 className="font-heading mb-4 text-xl font-semibold">{title}</h2> : null}
      {children}
    </section>
  );
}

export function IntegrationDetail({ id }: { id: string }) {
  const t = useTranslations('Integrations');
  const item = catalogItem(id);
  const category = item?.category;
  useEffect(() => {
    if (category) rememberCatalogTab(category);
  }, [category]);
  const [data, setData] = useState<ListResponse | null>(null);
  const [calls, setCalls] = useState<Call[]>([]);
  const [openCall, setOpenCall] = useState<Call | null>(null);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [report, setReport] = useState<AdsReport | null>(null);
  const [summary, setSummary] = useState<Summary>(EMPTY_SUMMARY);
  const [whatsapp, setWhatsapp] = useState<WhatsAppConnection[]>([]);
  const [now] = useState(() => Date.now());

  const load = useCallback(async () => {
    const [list, activity, ads, sum, wa] = await Promise.allSettled([
      api<ListResponse>('/api/integrations'),
      api<{ calls: Call[] }>('/api/integrations/activity'),
      id === 'meta_ads' ||
      id === 'tiktok_ads' ||
      id === 'meta_conversion_leads' ||
      id === 'tiktok_conversions'
        ? api<AdsReport>('/api/ads/report')
        : Promise.resolve(null),
      api<Summary>('/api/integrations/summary'),
      api<{ connections: WhatsAppConnection[] }>('/api/whatsapp/connections'),
    ]);
    if (sum.status === 'fulfilled') setSummary(sum.value);
    if (wa.status === 'fulfilled') setWhatsapp(wa.value.connections);
    if (list.status === 'fulfilled') setData(list.value);
    if (activity.status === 'fulfilled') setCalls(activity.value.calls);
    if (ads.status === 'fulfilled') setReport(ads.value);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Google sends the admin back to ?google=<result> after the consent screen.
  const tGoogleResult = useTranslations('Settings.integrations.google');
  const tContactsResult = useTranslations('Integrations.googleContacts.result');
  useEffect(() => {
    const g = new URLSearchParams(window.location.search).get('google');
    if (!g) return;
    const own = ['connected', 'reconnected', 'scopes'].includes(g) && id === 'google_contacts';
    (g === 'connected' || g === 'reconnected' ? toast.success : toast.error)(
      own ? tContactsResult(g) : tGoogleResult(g)
    );
    const u = new URL(window.location.href);
    u.searchParams.delete('google');
    window.history.replaceState(null, '', u.toString());
  }, [tGoogleResult, tContactsResult, id]);

  // The network sends the admin back to ?ads=<result> after sign-in.
  const tAdsResult = useTranslations('Integrations.ads.result');
  useEffect(() => {
    const r = new URLSearchParams(window.location.search).get('ads');
    if (!r) return;
    (r === 'connected' || r === 'reconnected' ? toast.success : toast.error)(
      tAdsResult(r)
    );
    const u = new URL(window.location.href);
    u.searchParams.delete('ads');
    window.history.replaceState(null, '', u.toString());
  }, [tAdsResult]);

  if (!item) {
    return (
      <div className="space-y-4">
        <HeaderBack href="/integrations" label={t('back')} />
        <p className="text-muted-foreground text-sm">404</p>
      </div>
    );
  }

  const rows =
    data && item.kind
      ? data.integrations.filter((i) => i.kind === item.kind)
      : [];
  const state = itemState(item, data?.integrations ?? [], whatsapp, summary);
  const notLive = data?.live?.[item.id] === false;
  const rowIds = new Set(rows.map((r) => r.id));
  const isConv =
    item.kind === 'meta_conversions' || item.kind === 'tiktok_conversions';
  const isAds =
    item.kind === 'meta_ads' || item.kind === 'tiktok_ads' || isConv; // both log syncs/events to integration_sync_log
  const adsLog = (report?.syncLog ?? []).filter((l) =>
    rowIds.has(l.integration_id)
  );
  const myCalls = calls.filter(
    (c) => c.integration_id && rowIds.has(c.integration_id)
  );
  const events24h = isAds
    ? adsLog.filter((l) => now - new Date(l.created_at).getTime() < DAY_MS)
        .length
    : myCalls.filter((c) => now - new Date(c.created_at).getTime() < DAY_MS)
        .length;
  const lastSync =
    rows
      .map((r) => r.last_ok_at)
      .filter(Boolean)
      .sort()
      .pop() ?? null;
  const usage = data?.usage;
  // One connection, shown with a Disconnect button on the right of the header. (MCP / HTTP can hold several: they keep their per-row menu.)
  const canDisconnect = !notLive && rows.length === 1 && SINGLE_KINDS.includes(item.kind as string);
  // Google Calendar / Contacts: once connected, the card is titled with the integration's name, not "Connect …".
  const lean = item.kind === 'google_calendar' || item.kind === 'google_contacts';
  const guideKeys = ['1', '2', '3', '4'].filter((n) =>
    t.has(`catalog.${item.id}.steps.${n}`)
  );
  const googleMissing =
    item.kind === 'google_calendar' &&
    data?.platform?.google_calendar === false;

  return (
    <div className="space-y-6">
      <HeaderBack href="/integrations" label={t('back')} />

      <header className="flex items-start gap-4">
        <LogoTile item={item} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-heading text-3xl font-semibold tracking-tight">
              {item.name}
            </h1>
            <StatusPill state={state} />
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            {t(`catalog.${item.id}.description`)}
          </p>
        </div>
        {canDisconnect ? <DisconnectButton name={item.name} row={rows[0]} onDone={() => void load()} /> : null}
      </header>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="text-primary size-6 animate-spin" />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="space-y-6">
            <Panel
              title={lean && rows.length > 0 ? undefined : t('connectCard.title', { name: item.name })}
              bare={item.kind === 'google_calendar' && rows.length > 0 && !notLive}
            >
              {notLive ? (
                <p className="text-muted-foreground text-sm">
                  {t('notLiveNote')}
                </p>
              ) : item.kind === 'google_contacts' ? (
                <GoogleContactsConnection
                  row={rows[0]}
                  platformOk={data?.platform?.google_contacts !== false}
                  usage={usage}
                  onChange={() => void load()}
                />
              ) : isConv ? (
                <ConversionsConnection
                  network={item.kind === 'meta_conversions' ? 'meta' : 'tiktok'}
                  name={item.name}
                  row={rows[0]}
                  usage={usage}
                  onChange={() => void load()}
                />
              ) : isAds ? (
                <AdsConnection
                  network={item.kind === 'meta_ads' ? 'meta' : 'tiktok'}
                  name={item.name}
                  row={rows[0]}
                  platformOk={
                    data?.platform?.[item.kind as 'meta_ads' | 'tiktok_ads'] !==
                    false
                  }
                  report={report}
                  usage={usage}
                  onChange={() => void load()}
                />
              ) : (
                <ConnectBody
                  item={item}
                  rows={rows}
                  summary={summary}
                  whatsapp={whatsapp}
                  googleMissing={googleMissing}
                  usage={usage}
                  enabledTotal={enabledToolCount(data?.integrations ?? [])}
                  onAdd={() => setAdding(true)}
                  onChange={() => void load()}
                />
              )}
            </Panel>
            {item.kind === 'google_calendar' ? (
              <p className="text-muted-foreground px-1 text-xs">
                <Link href="/privacy" className="underline" target="_blank">
                  {t('googleData')}
                </Link>
              </p>
            ) : null}
            {data?.keys?.[item.id] && data.keys[item.id].mode !== 'platform' && !notLive ? (
              <Panel title={t('credentials.title')}>
                <CredentialsPanel id={item.id} status={data.keys[item.id]} onChange={() => void load()} />
              </Panel>
            ) : null}
            {/* The setup guide is for getting connected; once connected it is just noise. */}
            {guideKeys.length > 0 && state !== 'connected' ? (
              <Panel title={t('guide.title')}>
                <ol className="text-muted-foreground space-y-3 text-sm">
                  {guideKeys.map((n, idx) => (
                    <li key={n}>
                      {idx + 1}. {t(`catalog.${item.id}.steps.${n}`)}
                    </li>
                  ))}
                </ol>
              </Panel>
            ) : null}
          </div>

          <div className="space-y-6">
            <Panel title={t('connection.title')}>
              <dl className="space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <dt>{t('connection.state')}</dt>
                  <dd>
                    <StatusPill
                      state={state === 'none' ? 'not_connected' : state}
                    />
                  </dd>
                </div>
                {item.kind ? (
                  <>
                    <div className="flex items-center justify-between">
                      <dt>{t('connection.lastSync')}</dt>
                      <dd className="font-mono">
                        {lastSync ? fmt(lastSync) : t('connection.never')}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt>{t('connection.events')}</dt>
                      <dd className="font-mono">{events24h}</dd>
                    </div>
                  </>
                ) : null}
                {item.kind && usage ? (
                  <div>
                    <div className="text-muted-foreground flex items-center justify-between text-xs">
                      <span>{t('connection.quota')}</span>
                      <span>
                        {usage.limit === null
                          ? t('connection.unlimited')
                          : `${Math.min(100, Math.round((usage.used / Math.max(1, usage.limit)) * 100))}%`}
                      </span>
                    </div>
                    <div className="bg-muted mt-1.5 h-1.5 overflow-hidden rounded-full">
                      <div
                        className="bg-primary h-full"
                        style={{
                          width:
                            usage.limit === null
                              ? '0%'
                              : `${Math.min(100, (usage.used / Math.max(1, usage.limit)) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : null}
              </dl>
            </Panel>
            <Panel title={t('log.title')}>
              {isAds ? (
                adsLog.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    {t('log.empty')}
                  </p>
                ) : (
                  <ul className="divide-border divide-y text-sm">
                    {adsLog.slice(0, 6).map((l) => (
                      <li
                        key={l.id}
                        className="flex items-center justify-between gap-2 py-2"
                      >
                        <span className="min-w-0 flex-1 truncate" title={l.status === 'ok' ? undefined : (l.message ?? undefined)}>
                          {l.status === 'ok'
                            ? `${l.rows_count} rows`
                            : l.message}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {l.status}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {fmt(l.created_at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              ) : myCalls.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t('log.empty')}
                </p>
              ) : (
                <ul className="divide-border divide-y text-sm">
                  {myCalls.slice(0, 6).map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => setOpenCall(c)}
                        className="hover:bg-muted/50 focus-visible:ring-ring -mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-md px-2 py-2 text-left focus-visible:ring-2 focus-visible:outline-none"
                      >
                        <span className="min-w-0 flex-1 truncate">{c.tool_name}</span>
                        <span className="text-muted-foreground text-xs">{c.status}</span>
                        <span className="text-muted-foreground text-xs">{fmt(c.created_at)}</span>
                        <ChevronRight className="text-muted-foreground size-3.5 shrink-0" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}

      {openCall ? <DeliveryDetailDialog call={openCall} onClose={() => setOpenCall(null)} /> : null}

      {adding && item.kind && item.kind !== 'google_calendar' && !isAds ? (
        <AddDialog
          kind={item.kind as 'mcp' | 'http' | 'paystack'}
          onClose={() => setAdding(false)}
          onCreated={() => {
            setAdding(false);
            void load();
          }}
        />
      ) : null}
    </div>
  );
}

function ConnectBody({
  item,
  rows,
  summary,
  whatsapp,
  googleMissing,
  usage,
  enabledTotal,
  onAdd,
  onChange,
}: {
  item: CatalogItem;
  rows: Integration[];
  summary: Summary;
  whatsapp: WhatsAppConnection[];
  googleMissing: boolean;
  usage?: Usage;
  enabledTotal: number;
  onAdd: () => void;
  onChange: () => void;
}) {
  const t = useTranslations('Integrations');
  const { useCases } = useAuth();
  const [busy, setBusy] = useState<'ogadesk' | 'reconnect' | null>(null);

  const addOgadesk = async () => {
    setBusy('ogadesk');
    try {
      await api('/api/integrations', { method: 'POST', body: JSON.stringify({ kind: 'ogadesk' }) });
      toast.success(t('connectCard.ogadeskAdded'));
      onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('connectCard.failed'));
    } finally {
      setBusy(null);
    }
  };

  // One after another. Paused servers are left alone: reconnecting would switch them back on.
  const live = rows.filter((r) => r.status !== 'disabled');
  const reconnectAll = async () => {
    setBusy('reconnect');
    const failed: string[] = [];
    for (const r of live) {
      try {
        await api(`/api/integrations/${r.id}/discover`, { method: 'POST' });
      } catch {
        failed.push(r.name);
      }
    }
    setBusy(null);
    if (failed.length > 0) toast.error(t('connectCard.reconnectFailed', { names: failed.join(', ') }));
    else toast.success(t('connectCard.reconnected', { count: live.length }));
    onChange();
  };

  if (item.status === 'coming_soon')
    return (
      <p className="text-muted-foreground text-sm">{t('comingSoonNote')}</p>
    );

  if (!item.kind) {
    return (
      <div className="space-y-3">
        {item.id === 'web_chat' ? (
          <p className="text-muted-foreground text-sm">
            {t('webChatCard.help')}
          </p>
        ) : null}
        {item.id === 'web_chat' && summary.liveChats.length > 0 ? (
          <ul className="divide-border divide-y rounded-lg border text-sm">
            {summary.liveChats.map((c) => (
              <li
                key={c.id}
                className="flex items-center justify-between gap-2 px-3 py-2"
              >
                <span className="min-w-0 flex-1 truncate font-medium">
                  {c.name}
                </span>
                <span className="text-muted-foreground text-xs">
                  {t(
                    `webChatCard.${c.status === 'active' ? 'active' : c.status === 'paused' ? 'paused' : 'draft'}`
                  )}
                </span>
                <Link
                  href={`/forms/${c.id}`}
                  className="text-primary text-xs font-medium hover:underline"
                >
                  {t('channelMenu.manageChat')}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {item.id === 'whatsapp' && whatsapp.length > 0 ? (
          <ul className="divide-border divide-y rounded-lg border text-sm">
            {whatsapp.map((w) => (
              <li
                key={w.id}
                className="flex items-center justify-between gap-2 px-3 py-2"
              >
                <span className="min-w-0 flex-1 truncate font-medium">
                  {w.label || w.verified_name || 'WhatsApp'}
                </span>
                <span className="text-muted-foreground text-xs">
                  {w.display_phone_number}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {item.href ? (
          <Button render={<Link href={item.href} />}>
            <ExternalLink className="size-4" />
            {item.id === 'whatsapp'
              ? t('channelMenu.manage')
              : item.id === 'web_chat'
                ? t('webChatCard.manage')
                : t('connectCard.openSettings')}
          </Button>
        ) : null}
      </div>
    );
  }

  const multi = item.kind === 'mcp' || item.kind === 'http';
  const canAddMore = multi || rows.length === 0;
  // Every new connection (including "Add another") counts toward the plan's limit.
  const full = canAddMore && isFull(usage);

  return (
    <div className="space-y-4">
      {googleMissing ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          {t('googleNotConfigured')}
        </p>
      ) : null}
      {full ? <LimitNotice usage={usage} /> : null}
      <div className="flex flex-wrap items-center gap-2">
      {canAddMore ? (
        item.kind === 'google_calendar' ? (
          <Button
            disabled={googleMissing || full}
            onClick={() =>
              (window.location.href = '/api/integrations/google/start')
            }
          >
            {t('connectCard.signIn')}
          </Button>
        ) : (
          <Button disabled={full} onClick={onAdd}>
            {rows.length > 0
              ? t('connectCard.addAnother')
              : t('connectCard.connectNow', { name: item.name })}
          </Button>
        )
      ) : null}
      {item.kind === 'mcp' ? (
        <RequireRole min="admin">
          {isFeatureEnabled('action.ogadeskTools', useCases) && !rows.some((r) => r.config.builtin === 'ogadesk') ? (
            <Button variant="outline" disabled={full || !!busy} onClick={() => void addOgadesk()}>
              {busy === 'ogadesk' ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {t('connectCard.addOgadesk')}
            </Button>
          ) : null}
          {live.length > 0 ? (
            <Button variant="ghost" className="ml-auto" disabled={!!busy} onClick={() => void reconnectAll()}>
              {busy === 'reconnect' ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              {t('connectCard.reconnectAll')}
            </Button>
          ) : null}
        </RequireRole>
      ) : null}
      </div>
      {rows.map((r) => (
        <div key={r.id} className="space-y-3">
          <IntegrationCard
            enabledTotal={enabledTotal}
            integration={r}
            onChange={onChange}
            onRemoved={onChange}
            compact={r.kind === 'google_calendar'}
            before={
              r.kind === 'google_calendar' && r.status === 'connected' ? (
                <GoogleCalendarsPanel integrationId={r.id} />
              ) : undefined
            }
          />
          {r.kind === 'paystack' && r.webhook_url ? (
            <PaystackWebhook url={r.webhook_url} />
          ) : null}
        </div>
      ))}
    </div>
  );
}

function PaystackWebhook({ url }: { url: string }) {
  const t = useTranslations('Integrations.paystackWebhook');
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2 rounded-lg border p-4">
      <p className="text-sm font-medium">{t('title')}</p>
      <p className="text-muted-foreground text-xs">{t('help')}</p>
      <div className="flex items-center gap-2">
        <code className="bg-muted min-w-0 flex-1 truncate rounded px-2 py-1.5 text-xs">{url}</code>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void navigator.clipboard.writeText(url).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? t('copied') : t('copy')}
        </Button>
      </div>
    </div>
  );
}
