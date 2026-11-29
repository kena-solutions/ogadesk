'use client';

import { useMemo, useState } from 'react';

import { faqCategories, filterFaqs, relativeTime, sortConversations, type ConversationSummary, type FaqItem } from '@/lib/chat/client-state';
import type { PublicStrings } from '@/lib/forms/public-strings';

// ============================================================
// The widget's landing screen: start a new conversation, pick up a
// previous one, browse the FAQ. All owner/visitor text is rendered as text.
// ============================================================

export type HomeTab = 'home' | 'chats' | 'help';

const rowCls = 'flex w-full items-start gap-3 rounded-xl border border-[color:var(--og-border)] bg-[var(--og-input)] px-3 py-2.5 text-left';

export function StartButton({ t, accent, onClick }: { t: PublicStrings; accent: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="w-full rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-sm" style={{ backgroundColor: accent }}>
      {t.chatNewConversation}
    </button>
  );
}

export function ConversationRow({ c, t, locale, onOpen }: { c: ConversationSummary; t: PublicStrings; locale: string; onOpen: (id: string) => void }) {
  const [now] = useState(() => Date.now());
  return (
    <button type="button" onClick={() => onOpen(c.id)} className={rowCls}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{c.preview ? `${c.last_sender === 'you' ? `${t.chatYou}: ` : ''}${c.preview}` : '…'}</span>
        <span className="mt-0.5 block text-xs text-[color:var(--og-muted)]">
          {relativeTime(c.last_message_at, now, locale)}
          {c.status === 'closed' ? ` · ${t.chatClosedBadge}` : ''}
        </span>
      </span>
      <span aria-hidden className="pt-0.5 text-[color:var(--og-muted)]">›</span>
    </button>
  );
}

export function HomeTabView({
  t, accent, greeting, history, locale, hasFaq, onNew, onOpen, onSeeAll, onHelp, sampleLabel,
}: {
  sampleLabel?: string;
  t: PublicStrings; accent: string; greeting: string; history: ConversationSummary[]; locale: string; hasFaq: boolean;
  onNew: () => void; onOpen: (id: string) => void; onSeeAll: () => void; onHelp: () => void;
}) {
  const recent = sortConversations(history).slice(0, 3);
  return (
    <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
      <p className="text-base font-semibold">{greeting}</p>
      {sampleLabel && history.length > 0 ? <p className="rounded-md bg-[var(--og-warn-bg)] px-2 py-1 text-[11px] text-[color:var(--og-warn-fg)]">{sampleLabel}</p> : null}
      <StartButton t={t} accent={accent} onClick={onNew} />
      {recent.length > 0 ? (
        <section aria-label={t.chatPrevious} className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--og-muted)]">{t.chatPrevious}</h2>
            {history.length > recent.length ? (
              <button type="button" onClick={onSeeAll} className="text-xs font-medium" style={{ color: accent }}>{t.chatSeeAll}</button>
            ) : null}
          </div>
          {recent.map((c) => <ConversationRow key={c.id} c={c} t={t} locale={locale} onOpen={onOpen} />)}
        </section>
      ) : null}
      {hasFaq ? (
        <button type="button" onClick={onHelp} className={rowCls}>
          <span className="flex-1 text-sm font-medium">{t.chatTabHelp}</span>
          <span aria-hidden className="text-[color:var(--og-muted)]">›</span>
        </button>
      ) : null}
    </div>
  );
}

export function ChatsTabView({ t, history, locale, onOpen, onNew, accent, sampleLabel }: { sampleLabel?: string; t: PublicStrings; history: ConversationSummary[]; locale: string; onOpen: (id: string) => void; onNew: () => void; accent: string }) {
  const list = sortConversations(history);
  return (
    <div className="flex-1 space-y-2 overflow-y-auto px-4 py-4">
      {sampleLabel ? <p className="rounded-md bg-[var(--og-warn-bg)] px-2 py-1 text-[11px] text-[color:var(--og-warn-fg)]">{sampleLabel}</p> : null}
      <h2 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--og-muted)]">{t.chatPrevious}</h2>
      {list.length === 0 ? <p className="py-6 text-center text-sm text-[color:var(--og-muted)]">{t.chatNoPrevious}</p> : list.map((c) => <ConversationRow key={c.id} c={c} t={t} locale={locale} onOpen={onOpen} />)}
      <div className="pt-2"><StartButton t={t} accent={accent} onClick={onNew} /></div>
    </div>
  );
}

export function FaqTabView({ t, accent, faqs, onNew, sampleLabel }: { t: PublicStrings; accent: string; faqs: FaqItem[]; onNew: () => void; sampleLabel?: string }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const categories = useMemo(() => faqCategories(faqs), [faqs]);
  const shown = useMemo(() => filterFaqs(faqs, query, category), [faqs, query, category]);
  return (
    <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
      {sampleLabel ? <p className="rounded-md bg-[var(--og-warn-bg)] px-2 py-1 text-[11px] text-[color:var(--og-warn-fg)]">{sampleLabel}</p> : null}
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t.chatFaqSearch}
        aria-label={t.chatFaqSearch}
        className="w-full rounded-lg border border-[color:var(--og-border)] bg-[var(--og-input)] px-3 py-2.5 text-sm text-[color:var(--og-fg)] placeholder:text-[color:var(--og-muted)] focus:outline-none focus:ring-2 focus:ring-[color:var(--og-ring)]"
      />
      {categories.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {[null, ...categories].map((c) => (
            <button
              key={c ?? '__all'}
              type="button"
              onClick={() => setCategory(c)}
              aria-pressed={category === c}
              className="rounded-full border px-3 py-1 text-xs font-medium"
              style={category === c ? { backgroundColor: accent, borderColor: accent, color: '#fff' } : { borderColor: 'var(--og-border)' }}
            >
              {c ?? t.chatAllCategories}
            </button>
          ))}
        </div>
      ) : null}
      {shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-[color:var(--og-muted)]">{t.chatFaqEmpty}</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((f) => {
            const open = openId === f.id;
            return (
              <li key={f.id} className="rounded-xl border border-[color:var(--og-border)] bg-[var(--og-input)]">
                <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : f.id)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-medium">
                  <span className="flex-1">{f.question}</span>
                  <span aria-hidden className="text-[color:var(--og-muted)]">{open ? '−' : '+'}</span>
                </button>
                {open ? <p className="whitespace-pre-wrap px-3 pb-3 text-sm text-[color:var(--og-muted)]">{f.answer}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" onClick={onNew} className="w-full rounded-xl border px-4 py-2.5 text-sm font-semibold" style={{ borderColor: accent, color: accent }}>
        {t.chatStillNeedHelp}
      </button>
    </div>
  );
}

export function TabBar({ t, accent, tab, onTab, tabs }: { t: PublicStrings; accent: string; tab: HomeTab; onTab: (tab: HomeTab) => void; tabs: HomeTab[] }) {
  if (tabs.length < 2) return null;
  const label: Record<HomeTab, string> = { home: t.chatTabHome, chats: t.chatTabChats, help: t.chatTabHelp };
  return (
    <nav className="flex shrink-0 border-t border-[color:var(--og-border)]" aria-label="Widget">
      {tabs.map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => onTab(k)}
          aria-current={tab === k ? 'page' : undefined}
          className="flex-1 py-2.5 text-xs font-semibold"
          style={{ color: tab === k ? accent : 'var(--og-muted)' }}
        >
          {label[k]}
        </button>
      ))}
    </nav>
  );
}
