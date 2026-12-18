'use client';

// Appears above the agents list when some agents are ticked: turn them on or off, delete them, or change the
// settings they share (channels, when to reply, reply limit, who gets handoffs) in one go.

import { useAuth } from '@/hooks/use-auth';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { BookMinus, BookPlus, ChevronDown, Loader2, Power, PowerOff, SlidersHorizontal, Trash2, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { memberLabel } from '@/lib/account/members';
import type { AgentChannel } from '@/lib/ai/agents';
import type { SourceDto } from '@/lib/ai/knowledge-client';
import type { AccountMember } from '@/types';

const CHANNELS: AgentChannel[] = ['whatsapp', 'web_chat'];

type BulkBody =
  | { action: 'on' | 'off' | 'delete' }
  | { action: 'update'; patch: Record<string, unknown> }
  | { action: 'knowledge_add' | 'knowledge_remove'; source_ids: string[] };

interface BulkResponse {
  done?: string[];
  skipped?: { id: string; code: string }[];
  error?: string;
}

export function AgentsBulkBar({
  ids,
  members,
  onClear,
  onChanged,
}: {
  ids: string[];
  members: AccountMember[];
  onClear: () => void;
  /** Called after the server applied the change; the list reloads. */
  onChanged: () => void;
}) {
  const t = useTranslations('Agents.bulk');
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [knowledge, setKnowledge] = useState<'add' | 'remove' | null>(null);

  const run = async (key: string, body: BulkBody): Promise<boolean> => {
    setBusy(key);
    try {
      const res = await fetch('/api/ai/agents/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, ...body }),
      });
      const data = (await res.json().catch(() => ({}))) as BulkResponse;
      if (!res.ok) {
        toast.error(data.error ?? t('failed'));
        return false;
      }
      const skipped = data.skipped ?? [];
      if (skipped.some((s) => s.code === 'default_undeletable')) toast.message(t('defaultKept'));
      else if (skipped.length > 0) toast.error(t('someFailed', { count: skipped.length }));
      if ((data.done ?? []).length > 0) toast.success(t('done', { count: (data.done ?? []).length }));
      onChanged();
      return true;
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!window.confirm(t('confirmDelete', { count: ids.length }))) return;
    if (await run('delete', { action: 'delete' })) onClear();
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2">
        <span className="mr-1 text-sm font-medium text-foreground">{t('selected', { count: ids.length })}</span>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onClear} disabled={!!busy}>
          <X className="mr-1 h-4 w-4" /> {t('clear')}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger disabled={!!busy} render={<Button variant="outline" size="sm" className="border-border text-foreground" />}>
            {busy && busy !== 'delete' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            {t('actions')}
            <ChevronDown className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="bg-popover border-border">
            <DropdownMenuItem onClick={() => void run('on', { action: 'on' })}>
              <Power className="size-4" /> {t('turnOn')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void run('off', { action: 'off' })}>
              <PowerOff className="size-4" /> {t('turnOff')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setKnowledge('add')}>
              <BookPlus className="size-4" /> {t('addKnowledge')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setKnowledge('remove')}>
              <BookMinus className="size-4" /> {t('removeKnowledge')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setEditing(true)}>
              <SlidersHorizontal className="size-4" /> {t('editSettings')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void remove()} className="text-destructive hover:text-destructive">
          {busy === 'delete' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1.5 h-4 w-4" />}
          {t('delete')}
        </Button>
      </div>

      {knowledge && (
        <KnowledgeDialog
          mode={knowledge}
          count={ids.length}
          saving={busy === 'knowledge'}
          onClose={() => setKnowledge(null)}
          onApply={async (sourceIds) => {
            if (await run('knowledge', { action: knowledge === 'add' ? 'knowledge_add' : 'knowledge_remove', source_ids: sourceIds })) {
              setKnowledge(null);
              onClear();
            }
          }}
        />
      )}

      {editing && (
        <SharedSettingsDialog
          count={ids.length}
          members={members}
          saving={busy === 'update'}
          onClose={() => setEditing(false)}
          onApply={async (patch) => {
            if (await run('update', { action: 'update', patch })) {
              setEditing(false);
              onClear();
            }
          }}
        />
      )}
    </>
  );
}

/** Only the settings the user touches are sent, so the rest stay as each agent has them. */
function SharedSettingsDialog({
  count,
  members,
  saving,
  onClose,
  onApply,
}: {
  count: number;
  members: AccountMember[];
  saving: boolean;
  onClose: () => void;
  onApply: (patch: Record<string, unknown>) => void;
}) {
  const { channels: visibleChannels } = useAuth();
  const t = useTranslations('Agents.bulk');
  const te = useTranslations('Agents.editor');
  const [channels, setChannels] = useState<AgentChannel[] | null>(null);
  const [replyMode, setReplyMode] = useState<'keep' | 'fallback' | 'always'>('keep');
  const [maxText, setMaxText] = useState<string | null>(null);
  const [pool, setPool] = useState<string[] | null>(null);

  const patch: Record<string, unknown> = {};
  if (channels) patch.channels = channels;
  if (replyMode !== 'keep') patch.reply_mode = replyMode;
  if (maxText !== null) {
    const n = Math.floor(Number(maxText));
    patch.auto_reply_max_per_conversation = maxText === '' || !Number.isFinite(n) || n < 1 ? null : Math.min(100, n);
  }
  if (pool) patch.handoff_member_ids = pool;
  const changed = Object.keys(patch).length > 0;

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('dialogTitle', { count })}</DialogTitle>
          <DialogDescription>{t('dialogHint')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label>{t('channels')}</Label>
            <div className="flex flex-wrap gap-4">
              {CHANNELS.filter((c) => !visibleChannels || visibleChannels.includes(c)).map((c) => (
                <label key={c} className="flex items-center gap-2 text-sm text-foreground">
                  <Checkbox
                    checked={(channels ?? []).includes(c)}
                    onCheckedChange={(v) => {
                      const base = channels ?? [];
                      setChannels(v === true ? CHANNELS.filter((x) => x === c || base.includes(x)) : base.filter((x) => x !== c));
                    }}
                    disabled={saving}
                  />
                  {te(`channel.${c}`)}
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="bulk-when">{te('replyWhen')}</Label>
            <Select value={replyMode} onValueChange={(v) => v && setReplyMode(v as typeof replyMode)} disabled={saving}>
              <SelectTrigger id="bulk-when" className="min-w-56">
                <SelectValue>{replyMode === 'keep' ? t('keep') : te(`replyWhenOption.${replyMode}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="keep">{t('keep')}</SelectItem>
                <SelectItem value="fallback">{te('replyWhenOption.fallback')}</SelectItem>
                <SelectItem value="always">{te('replyWhenOption.always')}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="bulk-max">{te('maxReplies')}</Label>
            <Input
              id="bulk-max"
              type="number"
              min={1}
              max={100}
              value={maxText ?? ''}
              placeholder={t('keep')}
              onChange={(e) => setMaxText(e.target.value)}
              className="w-28"
              disabled={saving}
            />
          </div>

          {members.length > 0 && (
            <div className="space-y-1.5">
              <Label>{te('handoffTo')}</Label>
              <ul className="max-h-40 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {members.map((m) => (
                  <li key={m.user_id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/30">
                      <Checkbox
                        checked={(pool ?? []).includes(m.user_id)}
                        onCheckedChange={(v) => {
                          const base = pool ?? [];
                          setPool(v === true ? [...base, m.user_id] : base.filter((id) => id !== m.user_id));
                        }}
                        disabled={saving}
                      />
                      <span className="truncate text-foreground">{memberLabel(m)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button onClick={() => onApply(patch)} disabled={saving || !changed}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pick library sources to add to, or take off, every selected agent. Their other sources stay as they are. */
function KnowledgeDialog({
  mode,
  count,
  saving,
  onClose,
  onApply,
}: {
  mode: 'add' | 'remove';
  count: number;
  saving: boolean;
  onClose: () => void;
  onApply: (sourceIds: string[]) => void;
}) {
  const t = useTranslations('Agents.bulk');
  const [sources, setSources] = useState<SourceDto[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/ai/knowledge/sources', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { sources: [] }))
      .then((j) => !cancelled && setSources((j.sources ?? []) as SourceDto[]))
      .catch(() => !cancelled && setSources([]));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(mode === 'add' ? 'addKnowledgeTitle' : 'removeKnowledgeTitle', { count })}</DialogTitle>
          <DialogDescription>{t(mode === 'add' ? 'addKnowledgeHint' : 'removeKnowledgeHint')}</DialogDescription>
        </DialogHeader>

        {sources === null ? (
          <div className="flex justify-center py-8 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : sources.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('noSources')}</p>
        ) : (
          <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {sources.map((s) => (
              <li key={s.id}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/30">
                  <Checkbox
                    checked={picked.includes(s.id)}
                    onCheckedChange={(v) => setPicked((p) => (v === true ? [...p, s.id] : p.filter((x) => x !== s.id)))}
                    disabled={saving}
                  />
                  <span className="truncate text-foreground">{s.name}</span>
                </label>
              </li>
            ))}
          </ul>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button onClick={() => onApply(picked)} disabled={saving || picked.length === 0}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t(mode === 'add' ? 'addKnowledgeRun' : 'removeKnowledgeRun', { count: picked.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
