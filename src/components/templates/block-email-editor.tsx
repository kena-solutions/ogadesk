'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Clapperboard, Code2, Copy, ShoppingBag, GripVertical, Heading1, ImageIcon, Loader2, Menu, Minus, MoveVertical, MousePointerClick, Plus, Redo2, Share2, Star, Trash2, Type, Undo2, Monitor, Smartphone } from 'lucide-react';
import { toast } from 'sonner';

import { VariablePicker } from '@/components/templates/variable-picker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Textarea } from '@/components/ui/textarea';
import { blockRows, MAX_BLOCKS, newBlock, SOCIAL, type Align, type Block, type BlocksDoc, type BlockType, type FontKey, type PageStyle } from '@/lib/templates/blocks';
import { sanitizeEmailHtml } from '@/lib/templates/html';
import { cn } from '@/lib/utils';

const PALETTE: { type: BlockType; icon: typeof Type; label: string }[] = [
  { type: 'title', icon: Heading1, label: 'blockTitle' },
  { type: 'text', icon: Type, label: 'blockText' },
  { type: 'image', icon: ImageIcon, label: 'blockImage' },
  { type: 'video', icon: Clapperboard, label: 'blockVideo' },
  { type: 'product', icon: ShoppingBag, label: 'blockProduct' },
  { type: 'button', icon: MousePointerClick, label: 'blockButton' },
  { type: 'logo', icon: Star, label: 'blockLogo' },
  { type: 'social', icon: Share2, label: 'blockSocial' },
  { type: 'navigation', icon: Menu, label: 'blockNavigation' },
  { type: 'html', icon: Code2, label: 'blockHtml' },
  { type: 'divider', icon: Minus, label: 'blockDivider' },
  { type: 'spacer', icon: MoveVertical, label: 'blockSpacer' },
];

async function uploadImage(file: File): Promise<string | null> {
  const body = new FormData();
  body.set('file', file);
  const r = await fetch('/api/templates/email/image', { method: 'POST', body }).catch(() => null);
  const d = (await r?.json().catch(() => null)) as { url?: string } | null;
  return r?.ok && d?.url ? d.url : null;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1 text-sm">
      <span className="text-xs font-medium">{label}</span>
      {children}
    </div>
  );
}

function AlignField({ value, onChange }: { value: Align; onChange: (a: Align) => void }) {
  const t = useTranslations('EmailEditor');
  return (
    <Field label={t('fAlign')}>
      <SegmentedControl
        value={value}
        onChange={onChange}
        options={[
          { value: 'left', label: t('alignLeft') },
          { value: 'center', label: t('alignCenter') },
          { value: 'right', label: t('alignRight') },
        ]}
      />
    </Field>
  );
}

function ColorField({ label, value, fallback, onChange, optional }: { label: string; value: string; fallback: string; onChange: (c: string) => void; optional?: boolean }) {
  const t = useTranslations('EmailEditor');
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input type="color" value={value || fallback} onChange={(e) => onChange(e.target.value)} className="h-8 w-12 cursor-pointer rounded border" aria-label={label} />
        {optional && value ? (
          <button type="button" className="text-muted-foreground text-xs underline" onClick={() => onChange('')}>
            {t('useDefault')}
          </button>
        ) : null}
      </div>
    </Field>
  );
}

function PictureField({ src, onSrc }: { src: string; onSrc: (src: string) => void }) {
  const t = useTranslations('EmailEditor');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    const url = await uploadImage(file);
    setBusy(false);
    if (url) onSrc(url);
    else toast.error(t('uploadFailed'));
  }
  return (
    <Field label={t('fImage')}>
      <div className="space-y-2">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" className="max-h-24 rounded border" />
        ) : null}
        <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null} {busy ? t('uploading') : t('upload')}
        </Button>
        <Input value={src} placeholder="https://" maxLength={500} onChange={(e) => onSrc(e.target.value)} aria-label={t('fImageUrl')} />
      </div>
    </Field>
  );
}

function ImageFields({ block, update }: { block: Extract<Block, { type: 'image' | 'logo' | 'video' }>; update: (patch: Record<string, unknown>) => void }) {
  const t = useTranslations('EmailEditor');
  return (
    <>
      <PictureField src={block.src} onSrc={(src) => update({ src })} />
      <Field label={t('fAlt')}><Input value={block.alt} maxLength={200} onChange={(e) => update({ alt: e.target.value })} /></Field>
      <Field label={block.type === 'video' ? t('fVideoLink') : t('fLink')}><Input value={block.href} placeholder="https://" maxLength={500} onChange={(e) => update({ href: e.target.value })} /></Field>
      {block.type === 'video' ? <Field label={t('fCaption')}><Input value={block.caption} maxLength={80} onChange={(e) => update({ caption: e.target.value })} /></Field> : null}
      <Field label={`${t('fWidth')}: ${block.width}%`}>
        <input type="range" min={10} max={100} step={5} value={block.width} onChange={(e) => update({ width: Number(e.target.value) })} className="w-full" />
      </Field>
      <AlignField value={block.align} onChange={(align) => update({ align })} />
    </>
  );
}

function ListFields<T extends { url: string }>({ items, onChange, blank, render }: { items: T[]; onChange: (items: T[]) => void; blank: T; render: (item: T, set: (patch: Partial<T>) => void) => React.ReactNode }) {
  const t = useTranslations('EmailEditor');
  return (
    <div className="space-y-2">
      {items.map((item, i) => (
        <div key={i} className="flex items-start gap-1.5 rounded-lg border p-2">
          <div className="min-w-0 flex-1 space-y-1.5">{render(item, (patch) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x))))}</div>
          <button type="button" aria-label={t('delete')} className="text-muted-foreground hover:text-destructive p-1" onClick={() => onChange(items.filter((_, j) => j !== i))}>
            <Trash2 className="size-4" />
          </button>
        </div>
      ))}
      {items.length < 10 ? (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...items, blank])}>
          <Plus className="size-4" /> {t('addItem')}
        </Button>
      ) : null}
    </div>
  );
}

function Properties({ block, update, style }: { block: Block; update: (patch: Record<string, unknown>) => void; style: PageStyle }) {
  const t = useTranslations('EmailEditor');
  switch (block.type) {
    case 'title':
      return (
        <>
          <Field label={t('fText')}><Input value={block.text} maxLength={300} onChange={(e) => update({ text: e.target.value })} /></Field>
          <Field label={t('fLevel')}>
            <SegmentedControl value={String(block.level)} onChange={(v) => update({ level: Number(v) })} options={[{ value: '1', label: t('heading1') }, { value: '2', label: t('heading2') }, { value: '3', label: t('heading3') }]} />
          </Field>
          <AlignField value={block.align} onChange={(align) => update({ align })} />
          <ColorField label={t('fColor')} value={block.color} fallback={style.textColor} optional onChange={(color) => update({ color })} />
        </>
      );
    case 'text':
      return (
        <>
          <Field label={t('fText')}>
            <Textarea rows={6} value={block.text} maxLength={5000} onChange={(e) => update({ text: e.target.value })} />
            <div className="flex justify-end"><VariablePicker onPick={(tag) => update({ text: `${block.text}${tag}` })} /></div>
          </Field>
          <Field label={`${t('fSize')}: ${block.size}px`}><input type="range" min={12} max={24} value={block.size} onChange={(e) => update({ size: Number(e.target.value) })} className="w-full" /></Field>
          <AlignField value={block.align} onChange={(align) => update({ align })} />
          <ColorField label={t('fColor')} value={block.color} fallback={style.textColor} optional onChange={(color) => update({ color })} />
        </>
      );
    case 'image':
    case 'logo':
    case 'video':
      return <ImageFields block={block} update={update} />;
    case 'product':
      return (
        <>
          <PictureField src={block.src} onSrc={(src) => update({ src })} />
          <Field label={t('fName')}><Input value={block.name} maxLength={120} onChange={(e) => update({ name: e.target.value })} /></Field>
          <Field label={t('fPrice')}><Input value={block.price} maxLength={40} onChange={(e) => update({ price: e.target.value })} /></Field>
          <Field label={t('fDescription')}><Textarea rows={3} value={block.description} maxLength={600} onChange={(e) => update({ description: e.target.value })} /></Field>
          <Field label={t('fLabel')}><Input value={block.label} maxLength={80} onChange={(e) => update({ label: e.target.value })} /></Field>
          <Field label={t('fLink')}><Input value={block.href} placeholder="https://" maxLength={500} onChange={(e) => update({ href: e.target.value })} /></Field>
        </>
      );
    case 'button':
      return (
        <>
          <Field label={t('fLabel')}><Input value={block.label} maxLength={80} onChange={(e) => update({ label: e.target.value })} /></Field>
          <Field label={t('fLink')}><Input value={block.href} placeholder="https://" maxLength={500} onChange={(e) => update({ href: e.target.value })} /></Field>
          <AlignField value={block.align} onChange={(align) => update({ align })} />
          <ColorField label={t('styleButton')} value={block.color} fallback={style.buttonColor} optional onChange={(color) => update({ color })} />
          <ColorField label={t('styleButtonText')} value={block.textColor} fallback={style.buttonTextColor} optional onChange={(textColor) => update({ textColor })} />
        </>
      );
    case 'social':
      return (
        <>
          <ListFields
            items={block.items}
            onChange={(items) => update({ items })}
            blank={{ network: 'instagram' as (typeof SOCIAL)[number], url: 'https://' }}
            render={(item, set) => (
              <>
                <select value={item.network} onChange={(e) => set({ network: e.target.value as (typeof SOCIAL)[number] })} className="border-input bg-background h-8 w-full rounded-md border px-2 text-sm" aria-label={t('fNetwork')}>
                  {SOCIAL.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <Input value={item.url} placeholder="https://" maxLength={500} onChange={(e) => set({ url: e.target.value })} aria-label={t('fLink')} />
              </>
            )}
          />
          <AlignField value={block.align} onChange={(align) => update({ align })} />
        </>
      );
    case 'navigation':
      return (
        <>
          <ListFields
            items={block.items}
            onChange={(items) => update({ items })}
            blank={{ label: '', url: 'https://' }}
            render={(item, set) => (
              <>
                <Input value={item.label} maxLength={60} placeholder={t('fLabel')} onChange={(e) => set({ label: e.target.value })} aria-label={t('fLabel')} />
                <Input value={item.url} placeholder="https://" maxLength={500} onChange={(e) => set({ url: e.target.value })} aria-label={t('fLink')} />
              </>
            )}
          />
          <AlignField value={block.align} onChange={(align) => update({ align })} />
        </>
      );
    case 'html':
      return (
        <Field label={t('fHtmlCode')}>
          <Textarea rows={10} value={block.html} spellCheck={false} maxLength={50000} className="font-mono text-xs" onChange={(e) => update({ html: e.target.value })} />
          <p className="text-muted-foreground text-xs">{t('htmlNote')}</p>
        </Field>
      );
    case 'divider':
      return <ColorField label={t('fColor')} value={block.color} fallback="#e5e7eb" onChange={(color) => update({ color })} />;
    case 'spacer':
      return <Field label={`${t('fHeight')}: ${block.height}px`}><input type="range" min={4} max={120} value={block.height} onChange={(e) => update({ height: Number(e.target.value) })} className="w-full" /></Field>;
  }
}

function SortableBlock({ block, style, selected, onSelect, onDuplicate, onDelete, disabled }: { block: Block; style: PageStyle; selected: boolean; onSelect: () => void; onDuplicate: () => void; onDelete: () => void; disabled?: boolean }) {
  const t = useTranslations('EmailEditor');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id, disabled });
  // The same writer that makes the sent email draws the canvas, so what you see is what is sent.
  const rows = useMemo(() => sanitizeEmailHtml(blockRows(block, style)).html, [block, style]);
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('group relative cursor-pointer border-2', selected ? 'border-primary' : 'hover:border-primary/40 border-transparent', isDragging && 'z-10 opacity-60')}
      onClick={onSelect}
    >
      <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} className="pointer-events-none">
        <tbody dangerouslySetInnerHTML={{ __html: rows || '<tr><td style="padding:12px 24px;color:#9ca3af;font-size:13px;text-align:center">…</td></tr>' }} />
      </table>
      {selected && !disabled ? (
        <div className="bg-primary text-primary-foreground absolute -top-3 right-2 z-10 flex items-center gap-0.5 rounded-md px-1 py-0.5 shadow">
          <button type="button" aria-label={t('drag')} className="cursor-grab p-1" {...attributes} {...listeners}><GripVertical className="size-3.5" /></button>
          <button type="button" aria-label={t('duplicate')} className="p-1" onClick={(e) => (e.stopPropagation(), onDuplicate())}><Copy className="size-3.5" /></button>
          <button type="button" aria-label={t('delete')} className="p-1" onClick={(e) => (e.stopPropagation(), onDelete())}><Trash2 className="size-3.5" /></button>
        </div>
      ) : null}
    </div>
  );
}

const FONT_LABEL: Record<FontKey, 'fontSans' | 'fontSerif' | 'fontMono'> = { sans: 'fontSans', serif: 'fontSerif', mono: 'fontMono' };

/** The drag and drop editor: blocks on a canvas, a palette on the left, the chosen block's settings on the right. */
export function BlockEmailEditor({ doc, onChange, disabled }: { doc: BlocksDoc; onChange: (doc: BlocksDoc) => void; disabled?: boolean }) {
  const t = useTranslations('EmailEditor');
  const [tab, setTab] = useState<'content' | 'style'>('content');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [past, setPast] = useState<BlocksDoc[]>([]);
  const [future, setFuture] = useState<BlocksDoc[]>([]);
  const last = useRef({ key: '', at: 0 });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  // `key` merges a burst of typing in one field into one undo step.
  const commit = useCallback(
    (next: BlocksDoc, key = '') => {
      const now = Date.now();
      if (!(key && last.current.key === key && now - last.current.at < 1500)) setPast((p) => [...p.slice(-49), doc]);
      last.current = { key, at: now };
      setFuture([]);
      onChange(next);
    },
    [doc, onChange],
  );
  const undo = () => {
    const prev = past.at(-1);
    if (!prev) return;
    setPast(past.slice(0, -1));
    setFuture([doc, ...future]);
    last.current = { key: '', at: 0 };
    onChange(prev);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture(future.slice(1));
    setPast([...past, doc]);
    onChange(next);
  };

  const selected = doc.blocks.find((b) => b.id === selectedId) ?? null;
  const st = doc.style;

  function add(type: BlockType) {
    if (doc.blocks.length >= MAX_BLOCKS) return;
    const block = newBlock(type);
    const at = selected ? doc.blocks.findIndex((b) => b.id === selected.id) + 1 : doc.blocks.length;
    commit({ ...doc, blocks: [...doc.blocks.slice(0, at), block, ...doc.blocks.slice(at)] });
    setSelectedId(block.id);
  }
  function remove(id: string) {
    commit({ ...doc, blocks: doc.blocks.filter((b) => b.id !== id) });
    setSelectedId(null);
  }
  function duplicate(b: Block) {
    if (doc.blocks.length >= MAX_BLOCKS) return;
    const copy = { ...structuredClone(b), id: newBlock('spacer').id } as Block;
    const at = doc.blocks.findIndex((x) => x.id === b.id) + 1;
    commit({ ...doc, blocks: [...doc.blocks.slice(0, at), copy, ...doc.blocks.slice(at)] });
    setSelectedId(copy.id);
  }
  function update(patch: Record<string, unknown>) {
    if (!selected) return;
    commit({ ...doc, blocks: doc.blocks.map((b) => (b.id === selected.id ? ({ ...b, ...patch } as Block) : b)) }, `${selected.id}:${Object.keys(patch).join(',')}`);
  }
  function setStyle(patch: Partial<PageStyle>) {
    commit({ ...doc, style: { ...st, ...patch } }, `style:${Object.keys(patch).join(',')}`);
  }
  function dragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    const from = doc.blocks.findIndex((b) => b.id === e.active.id);
    const to = doc.blocks.findIndex((b) => b.id === e.over!.id);
    if (from >= 0 && to >= 0) commit({ ...doc, blocks: arrayMove(doc.blocks, from, to) });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[200px_1fr_280px]">
      <div className="space-y-3">
        <SegmentedControl value={tab} onChange={setTab} options={[{ value: 'content', label: t('tabContent') }, { value: 'style', label: t('tabStyle') }]} />
        {tab === 'content' ? (
          <div className="grid grid-cols-2 gap-2">
            {PALETTE.map(({ type, icon: Icon, label }) => (
              <button key={type} type="button" disabled={disabled} onClick={() => add(type)} className="hover:bg-muted flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs font-medium disabled:opacity-50">
                <Icon className="size-5" />
                {t(label as 'blockTitle')}
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            <ColorField label={t('styleBackground')} value={st.background} fallback={st.background} onChange={(background) => setStyle({ background })} />
            <ColorField label={t('styleContent')} value={st.contentBackground} fallback={st.contentBackground} onChange={(contentBackground) => setStyle({ contentBackground })} />
            <Field label={`${t('styleWidth')}: ${st.width}px`}><input type="range" min={480} max={700} step={10} value={st.width} onChange={(e) => setStyle({ width: Number(e.target.value) })} className="w-full" /></Field>
            <Field label={t('styleFont')}>
              <select value={st.font} onChange={(e) => setStyle({ font: e.target.value as FontKey })} className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm">
                {(Object.keys(FONT_LABEL) as FontKey[]).map((f) => <option key={f} value={f}>{t(FONT_LABEL[f])}</option>)}
              </select>
            </Field>
            <ColorField label={t('styleText')} value={st.textColor} fallback={st.textColor} onChange={(textColor) => setStyle({ textColor })} />
            <ColorField label={t('styleLink')} value={st.linkColor} fallback={st.linkColor} onChange={(linkColor) => setStyle({ linkColor })} />
            <ColorField label={t('styleButton')} value={st.buttonColor} fallback={st.buttonColor} onChange={(buttonColor) => setStyle({ buttonColor })} />
            <ColorField label={t('styleButtonText')} value={st.buttonTextColor} fallback={st.buttonTextColor} onChange={(buttonTextColor) => setStyle({ buttonTextColor })} />
          </div>
        )}
      </div>

      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1">
            <Button type="button" variant="outline" size="icon-sm" aria-label={t('undo')} disabled={!past.length || disabled} onClick={undo}><Undo2 className="size-4" /></Button>
            <Button type="button" variant="outline" size="icon-sm" aria-label={t('redo')} disabled={!future.length || disabled} onClick={redo}><Redo2 className="size-4" /></Button>
          </div>
          <SegmentedControl
            className="w-auto"
            value={device}
            onChange={setDevice}
            options={[{ value: 'desktop', label: t('desktop'), icon: <Monitor className="size-4" />, iconOnly: true }, { value: 'mobile', label: t('mobile'), icon: <Smartphone className="size-4" />, iconOnly: true }]}
          />
        </div>
        <div className="max-h-[70vh] overflow-auto rounded-lg border p-4" style={{ backgroundColor: st.background }} onClick={() => setSelectedId(null)}>
          <div className="mx-auto" style={{ width: '100%', maxWidth: device === 'mobile' ? 375 : st.width, backgroundColor: st.contentBackground, borderRadius: 8, padding: '16px 0' }}>
            {doc.blocks.length === 0 ? <p className="text-muted-foreground px-6 py-10 text-center text-sm">{t('emptyCanvas')}</p> : null}
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dragEnd}>
              <SortableContext items={doc.blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
                {doc.blocks.map((b) => (
                  <div key={b.id} onClick={(e) => e.stopPropagation()}>
                    <SortableBlock block={b} style={st} selected={b.id === selectedId} disabled={disabled} onSelect={() => setSelectedId(b.id)} onDuplicate={() => duplicate(b)} onDelete={() => remove(b.id)} />
                  </div>
                ))}
              </SortableContext>
            </DndContext>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        {selected ? (
          <>
            <p className="text-sm font-medium">{t(PALETTE.find((p) => p.type === selected.type)!.label as 'blockTitle')}</p>
            <fieldset disabled={disabled} className="space-y-3">
              <Properties block={selected} update={update} style={st} />
            </fieldset>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">{t('selectBlock')}</p>
        )}
      </div>
    </div>
  );
}
