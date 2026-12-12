"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  CONVERSATION_SELECT,
  matchesChannelFilter,
  matchesContactFilters,
  matchesNumberFilter,
  normalizeConversations,
} from "@/lib/inbox/conversations";
import { CHANNEL_IDS, channelOf, type ChannelId } from "@/lib/channels/registry";
import { ChannelBadge } from "@/components/inbox/channel-badge";
import { StatusFilterMenu } from "@/components/integrations/status-filter-menu";
import { useIntegrationStatus } from "@/hooks/use-integration-status";
import { prefetchRecords } from "@/lib/integrations/records-cache";
import { connectionName, useWhatsAppConnections } from "@/hooks/use-whatsapp-connections";
import type { StatusFilterKind } from "@/lib/integrations/status-filters";
import { applyInboxFilter, type InboxFilter } from "@/lib/inbox/inbox-filters";
import { cn } from "@/lib/utils";
import type { Conversation, ConversationStatus, Tag } from "@/types";
import { Search, ChevronDown, X } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";

interface ConversationListProps {
  activeConversationId: string | null;
  onSelect: (conversation: Conversation) => void;
  conversations: Conversation[];
  onConversationsLoaded: (conversations: Conversation[]) => void;
  /**
   * Increment to force the fetch effect below to refire. The parent
   * bumps this on realtime reconnect / tab visibility → visible so the
   * list catches up on any events sent while the WS was disconnected
   * or the tab was throttled. Optional so existing callers keep working.
   */
  resyncToken?: number;
  initialFilter?: InboxFilter;
}

const STATUS_COLORS: Record<ConversationStatus, string> = {
  open: "bg-primary",
  pending: "bg-amber-500",
  closed: "bg-muted-foreground",
};


export function ConversationList({
  activeConversationId,
  onSelect,
  conversations,
  onConversationsLoaded,
  resyncToken = 0,
  initialFilter = "all",
}: ConversationListProps) {
  const t = useTranslations("Inbox.conversationList");
  
  const FILTER_OPTIONS: { label: string; value: InboxFilter }[] = useMemo(() => [
    { label: t("filterAll"), value: "all" },
    { label: t("filterUnread"), value: "unread" },
    { label: t("filterWaiting"), value: "waiting" },
    { label: t("filterUnassigned"), value: "unassigned" },
    { label: t("filterExpiring"), value: "expiring" },
    { label: t("filterOpen"), value: "open" },
    { label: t("filterPending"), value: "pending" },
    { label: t("filterClosed"), value: "closed" },
  ], [t]);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<InboxFilter>(initialFilter);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const [loading, setLoading] = useState(true);
  // Contact-based filters (issue #272). Tags use OR logic (a conversation
  // matches if its contact carries any selected tag), consistent with
  // Broadcast audience filtering. Company is an exact match on the field.
  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);
  const [selectedChannels, setSelectedChannels] = useState<ChannelId[]>([]);
  // Which WhatsApp numbers to show. Only offered with 2+ numbers; the list comes from a shared in-memory cache
  // (no request per render) and the choice is remembered on this device.
  const { connections: waNumbers, multiple: hasManyNumbers } = useWhatsAppConnections();
  const [selectedNumbers, setSelectedNumbers] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("inbox.numberFilter") ?? "[]");
      if (Array.isArray(saved)) setSelectedNumbers(saved.filter((x): x is string => typeof x === "string"));
    } catch {
      /* ignore a corrupt value */
    }
  }, []);
  // Drop numbers that no longer exist (removed since the choice was saved) so a stale id can't hide every conversation.
  const activeNumbers = useMemo(
    () => (hasManyNumbers ? selectedNumbers.filter((id) => waNumbers.some((n) => n.id === id)) : []),
    [hasManyNumbers, selectedNumbers, waNumbers]
  );
  const toggleNumber = useCallback((id: string) => {
    setSelectedNumbers((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem("inbox.numberFilter", JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);
  const tChannels = useTranslations("Channels");
  const tFilters = useTranslations("IntegrationFilters");
  // Appointment / Payment status filters (only offered when Google Calendar / Paystack is connected): the server says which
  // contacts match, and the list keeps those contacts' conversations.
  const integrationStatus = useIntegrationStatus();
  const [statusSel, setStatusSel] = useState<Record<StatusFilterKind, string | null>>({ appointment: null, payment: null });
  const [statusIds, setStatusIds] = useState<Record<StatusFilterKind, Set<string> | null>>({ appointment: null, payment: null });
  const pickStatus = useCallback((kind: StatusFilterKind, value: string | null) => {
    setStatusSel((s) => ({ ...s, [kind]: value }));
    setStatusIds((s) => ({ ...s, [kind]: null }));
    if (!value) return;
    fetch(`/api/integrations/status-contacts?kind=${kind}&value=${encodeURIComponent(value)}`)
      .then((r) => (r.ok ? r.json() : { ids: [] }))
      .then((j: { ids?: string[] }) => setStatusIds((s) => ({ ...s, [kind]: new Set(j.ids ?? []) })))
      .catch(() => setStatusIds((s) => ({ ...s, [kind]: new Set() })));
  }, []);

  // Keep the latest callback in a ref so the fetch effect below can
  // have a stable, empty-dep identity. Previously the fetch useCallback
  // depended on `onConversationsLoaded`, which depends on the parent's
  // `deepLinkConvId` - so every URL change (including one the parent
  // triggered via router.replace after a click) caused a fresh
  // conversations fetch. That extra refetch was the trigger for the
  // deep-link auto-select running a second time and wiping the active
  // thread's messages.
  // Mutation lives in an effect (not render) per React 19's refs rule;
  // the fetch runs once on mount so it's fine to read the slightly
  // older value - the very next render updates the ref for any
  // subsequent async completion.
  const onConversationsLoadedRef = useRef(onConversationsLoaded);
  useEffect(() => {
    onConversationsLoadedRef.current = onConversationsLoaded;
  });

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("conversations")
        .select(CONVERSATION_SELECT)
        .order("last_message_at", { ascending: false, nullsFirst: false });

      if (cancelled) return;

      if (error) {
        // Supabase errors have non-enumerable properties - log fields explicitly
        console.error("Failed to fetch conversations:", {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        setLoading(false);
        return;
      }

      onConversationsLoadedRef.current(normalizeConversations(data ?? []));
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // `resyncToken` is included so the parent can force a refetch when
    // the realtime channel reconnects or the tab regains focus - catches
    // up on any events sent while the WS was disconnected or throttled.
  }, [resyncToken]);

  // Tag definitions for the filter picker - loaded once so labels/colours
  // stay stable regardless of which conversations happen to be loaded.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("tags").select("*").order("name");
      if (!cancelled && data) setTags(data as Tag[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Company options are derived from the loaded conversations - there's no
  // separate companies table, and only companies with a live conversation
  // are worth offering as an inbox filter.
  const companies = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations) {
      const co = c.contact?.company?.trim();
      if (co) set.add(co);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [conversations]);

  const tagsById = useMemo(() => {
    const m = new Map<string, Tag>();
    for (const t of tags) m.set(t.id, t);
    return m;
  }, [tags]);

  const filtered = useMemo(() => {
    // Newest activity first (nulls last). Realtime patches update
    // last_message_at in place, so keep the order here, not just in the query.
    const stamp = (c: (typeof conversations)[number]) =>
      c.last_message_at ? new Date(c.last_message_at).getTime() : 0;
    const ordered = [...conversations].sort((a, b) => stamp(b) - stamp(a));
    let result = applyInboxFilter(ordered, filter, now);

    // Contact-based filters (tags via OR logic, exact company match).
    if (selectedTagIds.length > 0 || selectedCompany !== null) {
      result = result.filter((c) =>
        matchesContactFilters(c, {
          tagIds: selectedTagIds,
          company: selectedCompany,
        })
      );
    }

    if (selectedChannels.length > 0) {
      result = result.filter((c) => matchesChannelFilter(c, selectedChannels));
    }
    if (activeNumbers.length > 0) {
      result = result.filter((c) => matchesNumberFilter(c, activeNumbers));
    }

    for (const kind of ["appointment", "payment"] as const) {
      const ids = statusIds[kind];
      if (statusSel[kind] && ids) result = result.filter((c) => ids.has(c.contact_id));
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((c) => {
        const name = c.contact?.name?.toLowerCase() ?? "";
        const phone = c.contact?.phone?.toLowerCase() ?? "";
        const lastMsg = c.last_message_text?.toLowerCase() ?? "";
        return name.includes(q) || phone.includes(q) || lastMsg.includes(q);
      });
    }

    return result;
  }, [conversations, filter, now, search, selectedTagIds, selectedCompany, selectedChannels, activeNumbers, statusSel, statusIds]);

  // Warm the contact panel's Appointments / Payments for the conversations most likely to be opened next, so they show
  // instantly. Does nothing (no requests) unless a calendar or payments integration is connected.
  const topContactIds = filtered.slice(0, 5).map((c) => c.contact_id).join(",");
  useEffect(() => {
    if (!topContactIds) return;
    const ids = topContactIds.split(",");
    const run = () => void prefetchRecords(ids);
    if (typeof window.requestIdleCallback === "function") {
      const h = window.requestIdleCallback(run, { timeout: 3000 });
      return () => window.cancelIdleCallback(h);
    }
    const h = window.setTimeout(run, 500);
    return () => window.clearTimeout(h);
  }, [topContactIds]);

  const toggleTag = useCallback((id: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]
    );
  }, []);

  const toggleChannel = useCallback((id: ChannelId) => {
    setSelectedChannels((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]
    );
  }, []);

  const clearContactFilters = useCallback(() => {
    setSelectedTagIds([]);
    setSelectedCompany(null);
    setSelectedChannels([]);
    setSelectedNumbers([]);
    try {
      localStorage.removeItem("inbox.numberFilter");
    } catch {
      /* storage unavailable */
    }
    setStatusSel({ appointment: null, payment: null });
    setStatusIds({ appointment: null, payment: null });
  }, []);

  const hasContactFilters =
    selectedTagIds.length > 0 || selectedCompany !== null || selectedChannels.length > 0 || activeNumbers.length > 0 || statusSel.appointment !== null || statusSel.payment !== null;

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearch(e.target.value);
    },
    []
  );

  const handleSelect = useCallback(
    (conv: Conversation) => {
      onSelect(conv);
    },
    [onSelect]
  );

  const activeFilter = FILTER_OPTIONS.find((o) => o.value === filter);

  return (
    // w-full on mobile so the list occupies the whole viewport when it's
    // the single pane showing; fixed 320px on desktop where it shares the
    // row with the thread + contact sidebar.
    <div className="flex h-full w-full flex-col border-r border-border bg-card lg:w-80">
      {/* Search + Filter */}
      <div className="space-y-2 border-b border-border p-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={handleSearchChange}
            placeholder={t("searchPlaceholder")}
            className="border-border bg-muted pl-9 text-sm text-foreground placeholder-muted-foreground focus:border-primary/50"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex items-center justify-center h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground rounded-md hover:bg-muted">
                {activeFilter?.label ?? t("filterAll")}
                <ChevronDown className="h-3 w-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="border-border bg-popover"
            >
              {FILTER_OPTIONS.map((opt) => (
                <DropdownMenuItem
                  key={opt.value}
                  onClick={() => setFilter(opt.value)}
                  className={cn(
                    "text-sm",
                    filter === opt.value
                      ? "text-primary"
                      : "text-popover-foreground"
                  )}
                >
                  {opt.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {tags.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                  selectedTagIds.length > 0
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {t("tags")}
                {selectedTagIds.length > 0 && (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                    {selectedTagIds.length}
                  </span>
                )}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-64 w-56 border-border bg-popover"
              >
                {tags.map((t) => (
                  <DropdownMenuCheckboxItem
                    key={t.id}
                    checked={selectedTagIds.includes(t.id)}
                    onCheckedChange={() => toggleTag(t.id)}
                    className="text-sm text-popover-foreground"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: t.color }}
                      />
                      <span className="truncate">{t.name}</span>
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {companies.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex max-w-40 items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                  selectedCompany
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <span className="truncate">{selectedCompany ?? t("company")}</span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-64 w-56 border-border bg-popover"
              >
                <DropdownMenuItem
                  onClick={() => setSelectedCompany(null)}
                  className={cn(
                    "text-sm",
                    selectedCompany === null
                      ? "text-primary"
                      : "text-popover-foreground"
                  )}
                >
                  {t("allCompanies")}
                </DropdownMenuItem>
                {companies.map((co) => (
                  <DropdownMenuItem
                    key={co}
                    onClick={() => setSelectedCompany(co)}
                    className={cn(
                      "text-sm",
                      selectedCompany === co
                        ? "text-primary"
                        : "text-popover-foreground"
                    )}
                  >
                    <span className="truncate">{co}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                "inline-flex items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                selectedChannels.length + activeNumbers.length > 0
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t("channel")}
              {selectedChannels.length + activeNumbers.length > 0 && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                  {selectedChannels.length + activeNumbers.length}
                </span>
              )}
              <ChevronDown className="h-3 w-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-52 border-border bg-popover"
            >
              {CHANNEL_IDS.map((id) => (
                <DropdownMenuCheckboxItem
                  key={id}
                  checked={selectedChannels.includes(id)}
                  onCheckedChange={() => toggleChannel(id)}
                  closeOnClick
                  className="text-sm text-popover-foreground"
                >
                  <span className="flex items-center gap-2">
                    <ChannelBadge channel={id} label={tChannels(id)} size={16} className="ring-0" />
                    <span className="truncate">{tChannels(id)}</span>
                  </span>
                </DropdownMenuCheckboxItem>
              ))}
              {hasManyNumbers && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px] text-muted-foreground">{t("numbers")}</DropdownMenuLabel>
                  {waNumbers.map((n) => (
                    <DropdownMenuCheckboxItem
                      key={n.id}
                      checked={activeNumbers.includes(n.id)}
                      onCheckedChange={() => toggleNumber(n.id)}
                      closeOnClick
                      className="text-sm text-popover-foreground"
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{connectionName(n)}</span>
                        {n.display_phone_number && connectionName(n) !== n.display_phone_number && (
                          <span className="truncate text-[11px] text-muted-foreground">{n.display_phone_number}</span>
                        )}
                      </span>
                    </DropdownMenuCheckboxItem>
                  ))}
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {integrationStatus.calendar ? <StatusFilterMenu kind="appointment" value={statusSel.appointment} onChange={(v) => pickStatus("appointment", v)} /> : null}
          {integrationStatus.payments ? <StatusFilterMenu kind="payment" value={statusSel.payment} onChange={(v) => pickStatus("payment", v)} /> : null}
        </div>

        {hasContactFilters && (
          <div className="flex flex-wrap items-center gap-1">
            {selectedTagIds.map((id) => {
              const tag = tagsById.get(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleTag(id)}
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70"
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: tag?.color ?? "var(--muted-foreground)" }}
                  />
                  <span className="max-w-24 truncate">{tag?.name ?? t("tags")}</span>
                  <X className="h-3 w-3" />
                </button>
              );
            })}
            {selectedChannels.map((id) => (
              <button
                key={id}
                onClick={() => toggleChannel(id)}
                className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70"
              >
                <ChannelBadge channel={id} label={tChannels(id)} size={12} className="ring-0" />
                <span className="max-w-24 truncate">{tChannels(id)}</span>
                <X className="h-3 w-3" />
              </button>
            ))}
            {activeNumbers.map((id) => {
              const n = waNumbers.find((x) => x.id === id);
              return (
                <button
                  key={id}
                  onClick={() => toggleNumber(id)}
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70"
                >
                  <ChannelBadge channel="whatsapp" label={tChannels("whatsapp")} size={12} className="ring-0" />
                  <span className="max-w-24 truncate">{n ? connectionName(n) : id}</span>
                  <X className="h-3 w-3" />
                </button>
              );
            })}
            {(["appointment", "payment"] as const).map((kind) =>
              statusSel[kind] ? (
                <button
                  key={kind}
                  onClick={() => pickStatus(kind, null)}
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70"
                >
                  <span className="max-w-32 truncate">{tFilters(kind)}: {tFilters(`values.${statusSel[kind]}`)}</span>
                  <X className="h-3 w-3" />
                </button>
              ) : null
            )}
            {selectedCompany && (
              <button
                onClick={() => setSelectedCompany(null)}
                className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70"
              >
                <span className="max-w-24 truncate">{selectedCompany}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              onClick={clearContactFilters}
              className="px-1 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {t("clearAll")}
            </button>
          </div>
        )}
      </div>

      {/* Conversation Items.
          `min-h-0` is load-bearing: a flex child defaults to
          min-height:auto, so without it this ScrollArea grows to fit
          every conversation instead of shrinking to the remaining
          space, the list then overflows and gets clipped by the
          parent's overflow-hidden with no scrollbar (issue #229). */}
      <ScrollArea className="min-h-0 flex-1">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm text-muted-foreground">{t("noConversations")}</p>
          </div>
        ) : (
          <div className="flex flex-col">
            {filtered.map((conv) => (
              <ConversationItem
                key={conv.id}
                conversation={conv}
                isActive={conv.id === activeConversationId}
                onSelect={handleSelect}
                t={t}
              />
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

interface ConversationItemProps {
  conversation: Conversation;
  isActive: boolean;
  onSelect: (conversation: Conversation) => void;
  t: ReturnType<typeof useTranslations>;
}

function ConversationItem({
  conversation,
  isActive,
  onSelect,
  t,
}: ConversationItemProps) {
  const dateLocale = getDateLocale(useLocale());
  const tChannels = useTranslations("Channels");
  const contact = conversation.contact;
  const displayName = contact?.name || contact?.phone || t("unknown");
  const initials = displayName.charAt(0).toUpperCase();

  const handleClick = useCallback(() => {
    onSelect(conversation);
  }, [onSelect, conversation]);
  // Hovering a row is a strong hint it's about to be opened: fetch its Appointments / Payments now.
  const warm = useCallback(() => {
    void prefetchRecords([conversation.contact_id]);
  }, [conversation.contact_id]);

  const timeAgo = conversation.last_message_at
    ? formatDistanceToNow(new Date(conversation.last_message_at), {
        locale: dateLocale,
        addSuffix: false,
      })
    : "";

  return (
    <button
      onClick={handleClick}
      onMouseEnter={warm}
      onFocus={warm}
      className={cn(
        "flex w-full items-start gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/50",
        isActive && "border-l-2 border-primary bg-muted/70"
      )}
    >
      {/* Avatar */}
      <div className="relative h-10 w-10 shrink-0">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-sm font-medium text-foreground">
          {contact?.avatar_url ? (
            <img
              src={contact.avatar_url}
              alt={displayName}
              className="h-10 w-10 rounded-full object-cover"
            />
          ) : (
            initials
          )}
        </div>
        <ChannelBadge
          channel={channelOf(conversation)}
          label={tChannels(channelOf(conversation))}
          size={16}
          className="absolute -bottom-0.5 -right-0.5"
        />
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium text-foreground">
            {displayName}
          </span>
          <span className="shrink-0 text-[10px] text-muted-foreground">{timeAgo}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p className="truncate text-xs text-muted-foreground">
            {conversation.last_message_text || t("noMessagesYet")}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            {conversation.unread_count > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                {conversation.unread_count}
              </span>
            )}
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                STATUS_COLORS[conversation.status]
              )}
              title={conversation.status}
            />
          </div>
        </div>
      </div>
    </button>
  );
}
