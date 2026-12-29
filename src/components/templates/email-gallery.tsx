'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Code2, FileText, LayoutTemplate, Loader2, Sparkles } from 'lucide-react';

import { AiEmailCreator } from '@/components/templates/ai-email-creator';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmailPreview } from '@/components/templates/email-preview';
import type { TemplateCategory } from '@/lib/templates/categories';
import { useBrand } from '@/components/brand/use-brand';
import { blockWithBrand, brandStyle, withBrandButton } from '@/lib/brand/apply';
import { blocksToHtml, DEFAULT_STYLE, newBlock, type BlocksDoc } from '@/lib/templates/blocks';
import { EMAIL_GALLERY } from '@/lib/templates/gallery';
import type { EmailEditor, EmailTemplate, EmailTemplateSummary } from '@/lib/templates/email-templates';
import { cn } from '@/lib/utils';

export interface PickedContent {
  editor: EmailEditor;
  html: string;
  blocks?: BlocksDoc;
  /** The name the AI gave it; used only when the template has none yet. */
  name?: string;
  subject?: string;
  previewText?: string;
  /** Set by "Create with AI": the kind's category, or the one the AI decided. */
  category?: TemplateCategory;
  /** Parameters the AI used (transactional), with example values. */
  params?: { key: string; sample: string }[];
}

type Group = 'mine' | 'basic' | 'ready';
interface Entry { id: string; name: string; subject: string; previewText: string; html: string | null; editor: EmailEditor; blocks?: BlocksDoc; simpleHtml?: string }

/** "Add content": start from scratch, from a template of your own, or from one we wrote. */
export function EmailGallery({ open, onClose, onPick, currentId }: { open: boolean; onClose: () => void; onPick: (c: PickedContent) => void; currentId: string | null }) {
  const brand = useBrand();
  const t = useTranslations('EmailEditor');
  const [group, setGroup] = useState<Group>('basic');
  const [mine, setMine] = useState<EmailTemplateSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Record<string, EmailTemplate>>({});
  const [ai, setAi] = useState(false);

  useEffect(() => {
    if (!open || mine) return;
    let cancelled = false;
    void fetch('/api/templates/email', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ templates: EmailTemplateSummary[] }>) : null))
      .catch(() => null)
      .then((d) => !cancelled && setMine((d?.templates ?? []).filter((x) => x.id !== currentId)));
    return () => {
      cancelled = true;
    };
  }, [open, mine, currentId]);

  const entries: Entry[] = useMemo(() => {
    if (group === 'mine') return (mine ?? []).map((x) => ({ id: x.id, name: x.name, subject: x.subject, previewText: loaded[x.id]?.preview_text ?? '', html: loaded[x.id]?.html ?? null, editor: x.editor, blocks: (loaded[x.id]?.blocks as BlocksDoc | null) ?? undefined }));
    return EMAIL_GALLERY.filter((g) => g.group === group).map((g) => ({ id: g.id, name: g.name, subject: g.subject, previewText: g.previewText, html: blocksToHtml(g.blocks), editor: 'blocks' as const, blocks: g.blocks, simpleHtml: g.html }));
  }, [group, mine, loaded]);
  const current = entries.find((e) => e.id === selected) ?? entries[0] ?? null;

  // Your own templates load their body when you look at them.
  useEffect(() => {
    if (group !== 'mine' || !current || current.html !== null) return;
    let cancelled = false;
    void fetch(`/api/templates/email?id=${current.id}`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ template: EmailTemplate }>) : null))
      .catch(() => null)
      .then((d) => d && !cancelled && setLoaded((m) => ({ ...m, [d.template.id]: d.template })));
    return () => {
      cancelled = true;
    };
  }, [group, current]);

  const groups: { key: Group; label: string }[] = [
    { key: 'mine', label: t('groupMine') },
    { key: 'basic', label: t('groupBasic') },
    { key: 'ready', label: t('groupReady') },
  ];

  return (
    <>
    {ai && open ? <AiEmailCreator onBack={() => setAi(false)} onDone={(c) => (setAi(false), onPick(c))} /> : null}
    <Dialog open={open && !ai} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{t('addContent')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setAi(true)}>
            <Sparkles className="size-4" /> {t('aiCreate')}
          </Button>
          <span className="text-muted-foreground text-sm">{t('fromScratch')}</span>
          <Button variant="outline" size="sm" onClick={() => onPick({ editor: 'blocks', html: '', blocks: brand ? { style: brandStyle(DEFAULT_STYLE, brand), blocks: brand.logoUrl ? [blockWithBrand(newBlock('logo'), brand)] : [] } : { style: DEFAULT_STYLE, blocks: [] } })}>
            <LayoutTemplate className="size-4" /> {t('blocksEditor')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => onPick({ editor: 'simple', html: '' })}>
            <FileText className="size-4" /> {t('simpleEditor')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => onPick({ editor: 'html', html: '' })}>
            <Code2 className="size-4" /> {t('htmlEditor')}
          </Button>
        </div>
        <div className="grid min-h-[420px] gap-4 md:grid-cols-[180px_220px_1fr]">
          <div role="tablist" className="flex gap-1 md:flex-col">
            {groups.map((g) => (
              <button
                key={g.key}
                type="button"
                role="tab"
                aria-selected={group === g.key}
                onClick={() => (setGroup(g.key), setSelected(null))}
                className={cn('rounded-lg px-3 py-2 text-left text-sm font-medium', group === g.key ? 'bg-muted text-primary' : 'text-muted-foreground hover:bg-muted/60')}
              >
                {g.label}
              </button>
            ))}
          </div>
          <ul className="space-y-1">
            {group === 'mine' && !mine ? <Loader2 className="text-muted-foreground size-5 animate-spin" /> : null}
            {group === 'mine' && mine && mine.length === 0 ? <p className="text-muted-foreground text-sm">{t('noneMine')}</p> : null}
            {entries.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => setSelected(e.id)} className={cn('w-full rounded-lg border px-3 py-2 text-left text-sm', current?.id === e.id ? 'border-primary bg-primary/5' : 'hover:bg-muted/60')}>
                  {e.name}
                </button>
              </li>
            ))}
          </ul>
          <div className="space-y-3">
            {current ? (
              <>
                <EmailPreview html={current.html ?? ''} />
                <div className="flex flex-wrap justify-end gap-2">
                  {current.simpleHtml !== undefined ? (
                    <Button variant="outline" onClick={() => onPick({ editor: 'simple', html: current.simpleHtml!, subject: current.subject, previewText: current.previewText })}>
                      {t('useInSimple')}
                    </Button>
                  ) : null}
                  <Button disabled={current.html === null} onClick={() => onPick({ editor: current.editor, html: current.html ?? '', blocks: current.blocks && withBrandButton(current.blocks, brand), subject: current.subject, previewText: current.previewText })}>
                    {t('useTemplate')}
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
