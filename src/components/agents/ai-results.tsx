'use client';

// The Results block at the top of the Insights tab: how many chats the AI resolved by itself, how many it handed
// off, the hours that saved, and what it cost. "Hours saved" rests on one editable assumption (minutes per chat).

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, Info } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { resultsCsv, summarizeResults, parseMinutesPerChat, type AiResults } from '@/lib/ai/results';

/** Loads the results for the range; null while loading or when the viewer can't see them. */
export function useAiResults(days: number): { results: AiResults | null; loading: boolean; reload: () => void } {
  const [results, setResults] = useState<AiResults | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/ai/results?days=${days}`, { cache: 'no-store' });
      setResults(res.ok ? ((await res.json()) as AiResults) : null);
    } catch {
      setResults(null);
    } finally {
      setLoading(false);
    }
  }, [days]);
  useEffect(() => {
    void load();
  }, [load]);
  return { results, loading, reload: load };
}

function money(v: number): string {
  return `$${v < 0.01 ? v.toFixed(4) : v.toFixed(2)}`;
}

export function AiResultsBlock({
  days,
  agentName,
}: {
  days: number;
  agentName: (id: string | null) => string;
}) {
  const t = useTranslations('Agents.results');
  const { results, loading, reload } = useAiResults(days);
  // What the person is typing; null = show the saved value.
  const [typed, setTyped] = useState<string | null>(null);

  if (loading || !results || results.agents.length === 0) return null;

  const minutes = typed ?? String(results.minutes_per_chat);
  const totals = summarizeResults(results.agents, results.minutes_per_chat);
  const maxDay = Math.max(1, ...results.series.map((d) => d.resolved + d.handed_off));

  const saveMinutes = async () => {
    const v = parseMinutesPerChat(minutes);
    if (v === null || v === results.minutes_per_chat) return setTyped(null);
    const res = await fetch('/api/ai/results', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minutes_per_chat: v }),
    });
    if (!res.ok) {
      toast.error(t('saveFailed'));
      return setTyped(null);
    }
    setTyped(null);
    reload();
  };

  const download = () => {
    const blob = new Blob([resultsCsv(results, agentName)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-results-${days}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          {t('title')}
          <span title={t('definition')} className="text-muted-foreground">
            <Info className="h-3.5 w-3.5" />
          </span>
        </h3>
        <Button size="sm" variant="ghost" onClick={download}>
          <Download className="mr-1.5 h-4 w-4" /> {t('export')}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Tile label={t('resolved')} value={String(totals.resolved)} hint={t('ofChats', { count: totals.handled })} />
        <Tile label={t('resolutionRate')} value={totals.resolutionRate === null ? '–' : `${totals.resolutionRate}%`} hint={t('handedOffCount', { count: totals.handedOff })} />
        <Tile
          label={t('hoursSaved')}
          value={String(totals.hoursSaved)}
          hint={
            <label className="inline-flex items-center gap-1">
              {t('estimate')}
              <Input
                type="number"
                min={1}
                max={240}
                value={minutes}
                onChange={(e) => setTyped(e.target.value)}
                onBlur={() => void saveMinutes()}
                className="h-6 w-14 px-1.5 text-xs"
                aria-label={t('minutesPerChat')}
              />
              {t('minutes')}
            </label>
          }
        />
        <Tile
          label={t('costPerResolved')}
          value={totals.costPerResolved === null ? '–' : money(totals.costPerResolved)}
          hint={totals.costPerResolved === null ? t('costNote') : t('actionsCount', { count: totals.actions })}
        />
      </div>

      {results.series.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex h-24 items-end gap-1" role="img" aria-label={t('chartLabel')}>
            {results.series.map((d) => (
              <div key={d.day} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${d.day}: ${t('resolved')} ${d.resolved}, ${t('handedOff')} ${d.handed_off}`}>
                <div className="bg-muted-foreground/40" style={{ height: `${(d.handed_off / maxDay) * 100}%` }} />
                <div className="bg-primary" style={{ height: `${(d.resolved / maxDay) * 100}%` }} />
              </div>
            ))}
          </div>
          <p className="mt-2 flex gap-4 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-2 bg-primary" /> {t('resolved')}</span>
            <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-2 bg-muted-foreground/40" /> {t('handedOff')}</span>
          </p>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="px-3 py-2 font-medium">{t('agent')}</th>
              <th className="px-3 py-2 font-medium">{t('resolved')}</th>
              <th className="px-3 py-2 font-medium">{t('handedOff')}</th>
              <th className="px-3 py-2 font-medium">{t('open')}</th>
              <th className="px-3 py-2 font-medium">{t('topReason')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {results.agents.map((a) => {
              const top = Object.entries(a.reasons).sort((x, y) => y[1] - x[1])[0];
              return (
                <tr key={a.agent_id ?? 'none'}>
                  <td className="max-w-48 truncate px-3 py-2 text-foreground">{agentName(a.agent_id)}</td>
                  <td className="px-3 py-2">{a.resolved}</td>
                  <td className="px-3 py-2">{a.handed_off}</td>
                  <td className="px-3 py-2">{a.open}</td>
                  <td className="px-3 py-2 text-muted-foreground">{top ? `${t(`reason.${top[0]}`)} (${top[1]})` : '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-foreground">{value}</p>
      <div className="mt-1 text-xs text-muted-foreground">{hint}</div>
    </div>
  );
}
