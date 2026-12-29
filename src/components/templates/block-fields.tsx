'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlignJustify, GripVertical, Link2, Link2Off, Monitor, Plus, Smartphone, MonitorSmartphone, Trash2 } from 'lucide-react';

import { useBrand } from '@/components/brand/use-brand';
import { ImagePicker } from '@/components/media/image-picker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Textarea } from '@/components/ui/textarea';
import { UrlInput } from '@/components/ui/url-input';
import { formatHtml, safeHref } from '@/lib/templates/html';
import { setLayout } from '@/lib/templates/block-tree';
import { COLUMN_LAYOUT_IDS, COLUMN_LAYOUTS, defaultPad, SOCIAL, type Align, type Block, type Pad, type PageStyle, type Show, type SocialNetwork } from '@/lib/templates/blocks';
import { cn } from '@/lib/utils';

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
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

export function ColorField({ label, value, fallback, onChange, optional }: { label: string; value: string; fallback: string; onChange: (c: string) => void; optional?: boolean }) {
  const t = useTranslations('EmailEditor');
  const brandColors = useBrand()?.colors ?? [];
  return (
    <Field label={label}>
      <div className="flex flex-wrap items-center gap-2">
        <input type="color" value={value || fallback} onChange={(e) => onChange(e.target.value)} className="h-8 w-12 cursor-pointer rounded border" aria-label={label} />
        {optional && value ? (
          <button type="button" className="text-muted-foreground text-xs underline" onClick={() => onChange('')}>
            {t('useDefault')}
          </button>
        ) : null}
        {brandColors.slice(0, 6).map((c) => (
          <button key={c} type="button" title={`${t('brandTitle')}: ${c}`} aria-label={c} onClick={() => onChange(c)} className="size-6 rounded-md border" style={{ backgroundColor: c }} />
        ))}
      </div>
    </Field>
  );
}

function PictureField({ src, onSrc }: { src: string; onSrc: (src: string) => void }) {
  const t = useTranslations('EmailEditor');
  return (
    <Field label={t('fImage')}>
      <ImagePicker value={src || null} onChange={(url) => onSrc(url ?? '')} shape="wide" />
    </Field>
  );
}

/** A link: the app's one address box (https/http choice, domain suggestions), with its label. */
export function LinkField({ label, value, onChange }: { label?: string; value: string; onChange: (v: string) => void }) {
  const t = useTranslations('EmailEditor');
  const box = <UrlInput value={value} onChange={onChange} placeholder="example.com" aria-label={label ?? t('fLink')} />;
  return label ? <Field label={label}>{box}</Field> : box;
}

function ImageFields({ block, update }: { block: Extract<Block, { type: 'image' | 'logo' | 'video' }>; update: (patch: Record<string, unknown>) => void }) {
  const t = useTranslations('EmailEditor');
  return (
    <>
      <PictureField src={block.src} onSrc={(src) => update({ src })} />
      <Field label={t('fAlt')}><Input value={block.alt} maxLength={200} onChange={(e) => update({ alt: e.target.value })} /></Field>
      <LinkField label={block.type === 'video' ? t('fVideoLink') : t('fLink')} value={block.href} onChange={(href) => update({ href })} />
      {block.type === 'video' ? <Field label={t('fCaption')}><Input data-personalize value={block.caption} maxLength={80} onChange={(e) => update({ caption: e.target.value })} /></Field> : null}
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

function BlockFields({ block, update, style }: { block: Block; update: (patch: Record<string, unknown>) => void; style: PageStyle }) {
  const t = useTranslations('EmailEditor');
  switch (block.type) {
    case 'title':
      return (
        <>
          <Field label={t('fText')}><Input data-personalize value={block.text} maxLength={300} onChange={(e) => update({ text: e.target.value })} /></Field>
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
          <p className="text-muted-foreground rounded-lg border border-dashed p-3 text-xs">{t('textInPlace')}</p>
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
          <Field label={t('fName')}><Input data-personalize value={block.name} maxLength={120} onChange={(e) => update({ name: e.target.value })} /></Field>
          <Field label={t('fPrice')}><Input data-personalize value={block.price} maxLength={40} onChange={(e) => update({ price: e.target.value })} /></Field>
          <Field label={t('fDescription')}><Textarea data-personalize rows={3} value={block.description} maxLength={600} onChange={(e) => update({ description: e.target.value })} /></Field>
          <Field label={t('fLabel')}><Input data-personalize value={block.label} maxLength={80} onChange={(e) => update({ label: e.target.value })} /></Field>
          <LinkField label={t('fLink')} value={block.href} onChange={(href) => update({ href })} />
        </>
      );
    case 'button':
      return (
        <>
          <Field label={t('fLabel')}><Input data-personalize value={block.label} maxLength={80} onChange={(e) => update({ label: e.target.value })} /></Field>
          <LinkField label={t('fLink')} value={block.href} onChange={(href) => update({ href })} />
          {!safeHref(block.href) ? <p className="text-muted-foreground -mt-1 text-xs">{t('buttonNeedsLink')}</p> : null}
          <AlignField value={block.align} onChange={(align) => update({ align })} />
          <ColorField label={t('styleButton')} value={block.color} fallback={style.buttonColor} optional onChange={(color) => update({ color })} />
          <ColorField label={t('styleButtonText')} value={block.textColor} fallback={style.buttonTextColor} optional onChange={(textColor) => update({ textColor })} />
        </>
      );
    case 'social':
      return (
        <>
          <SocialList items={block.items} onChange={(items) => update({ items })} />
          <p className="text-muted-foreground -mt-1 text-xs">{t('socialNeedsLink')}</p>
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
                <LinkField value={item.url} onChange={(url) => set({ url })} />
              </>
            )}
          />
          <AlignField value={block.align} onChange={(align) => update({ align })} />
        </>
      );
    case 'html':
      return (
        <Field label={t('fHtmlCode')}>
          <Textarea
            data-personalize
            rows={12}
            value={block.html}
            spellCheck={false}
            wrap="off"
            maxLength={50000}
            className="overflow-x-auto font-mono text-xs leading-5 whitespace-pre"
            onChange={(e) => update({ html: e.target.value })}
            onBlur={(e) => { const f = formatHtml(e.target.value); if (f !== e.target.value) update({ html: f }); }}
            onPaste={(e) => {
              // One long pasted line is laid out at once.
              const pasted = e.clipboardData.getData('text');
              if (pasted && !pasted.includes('\n') && pasted.length > 80) { e.preventDefault(); update({ html: formatHtml(pasted) }); }
            }}
            onKeyDown={(e) => {
              // Tab indents by two spaces instead of leaving the box.
              if (e.key !== 'Tab') return;
              e.preventDefault();
              const box = e.currentTarget;
              const at = box.selectionStart;
              update({ html: `${box.value.slice(0, at)}  ${box.value.slice(box.selectionEnd)}` });
              requestAnimationFrame(() => box.setSelectionRange(at + 2, at + 2));
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs">{t('htmlNote')}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => update({ html: formatHtml(block.html) })}><AlignJustify className="size-4" /> {t('htmlFormat')}</Button>
          </div>
        </Field>
      );
    case 'columns':
      return (
        <div className="space-y-3">
          <Field label={t('colLayout')}>
            <div className="grid grid-cols-4 gap-1.5">
              {COLUMN_LAYOUT_IDS.map((id) => (
                <button key={id} type="button" aria-label={COLUMN_LAYOUTS[id].join(' / ')} aria-pressed={block.layout === id} onClick={() => update({ ...setLayout(block, id, COLUMN_LAYOUTS[id].length) })} className={cn('flex h-9 gap-0.5 rounded-md border p-1', block.layout === id ? 'border-primary bg-primary/10' : 'hover:bg-muted')}>
                  {COLUMN_LAYOUTS[id].map((w, i) => <span key={i} style={{ width: `${w}%` }} className={cn('rounded-sm', block.layout === id ? 'bg-primary/60' : 'bg-muted-foreground/30')} />)}
                </button>
              ))}
            </div>
          </Field>
          <Field label={`${t('colGap')}: ${block.gap}px`}><input type="range" min={0} max={48} step={4} value={block.gap} onChange={(e) => update({ gap: Number(e.target.value) })} className="w-full" /></Field>
          <ColorField label={t('colBackground')} value={block.background} fallback="#ffffff" optional onChange={(background) => update({ background })} />
          {block.cells.map((_, i) => (
            <ColorField key={i} label={t('colColumnColor', { n: i + 1 })} value={block.backgrounds[i] ?? ''} fallback="#f3f4f6" optional onChange={(c) => update({ backgrounds: block.backgrounds.map((x, j) => (j === i ? c : x)) })} />
          ))}
          <p className="text-muted-foreground text-xs">{t('colHint')}</p>
        </div>
      );
    case 'divider':
      return <ColorField label={t('fColor')} value={block.color} fallback="#e5e7eb" onChange={(color) => update({ color })} />;
    case 'spacer':
      return <Field label={`${t('fHeight')}: ${block.height}px`}><input type="range" min={4} max={120} value={block.height} onChange={(e) => update({ height: Number(e.target.value) })} className="w-full" /></Field>;
  }
}

const LABEL: Record<SocialNetwork, string> = { facebook: 'Facebook', instagram: 'Instagram', x: 'X', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', whatsapp: 'WhatsApp' };

type SocialItem = { network: SocialNetwork; url: string };

function SocialRow({ id, item, onChange, onRemove }: { id: string; item: SocialItem; onChange: (patch: Partial<SocialItem>) => void; onRemove: () => void }) {
  const t = useTranslations('EmailEditor');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('bg-card flex items-start gap-1.5 rounded-lg border p-2', isDragging && 'z-10 opacity-70')}>
      <button type="button" aria-label={t('drag')} className="text-muted-foreground mt-1.5 cursor-grab touch-none" {...attributes} {...listeners}><GripVertical className="size-4" /></button>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/email-icons/${item.network}.png`} alt="" width={24} height={24} className="size-6 rounded-full" />
          <select value={item.network} onChange={(e) => onChange({ network: e.target.value as SocialNetwork })} className="border-input bg-background h-8 min-w-0 flex-1 rounded-md border px-2 text-sm" aria-label={t('fNetwork')}>
            {SOCIAL.map((n) => <option key={n} value={n}>{LABEL[n]}</option>)}
          </select>
        </div>
        <LinkField value={item.url} onChange={(url) => onChange({ url })} />
      </div>
      <button type="button" aria-label={t('delete')} className="text-muted-foreground hover:text-destructive p-1" onClick={onRemove}><Trash2 className="size-4" /></button>
    </div>
  );
}

/** The social icons of a block: each with its address, drag to reorder, x to remove, and a button to add the next one. */
function SocialList({ items, onChange }: { items: SocialItem[]; onChange: (items: SocialItem[]) => void }) {
  const t = useTranslations('EmailEditor');
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const ids = items.map((_, i) => `s${i}`);
  const next = SOCIAL.find((n) => !items.some((i) => i.network === n));
  function end(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    onChange(arrayMove(items, ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id))));
  }
  return (
    <div className="space-y-2">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={end}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {items.map((item, i) => (
            <SocialRow key={ids[i]} id={ids[i]!} item={item} onChange={(patch) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x)))} onRemove={() => onChange(items.filter((_, j) => j !== i))} />
          ))}
        </SortableContext>
      </DndContext>
      {next && items.length < 10 ? (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...items, { network: next, url: '' }])}>
          <Plus className="size-4" /> {t('addIcons')}
        </Button>
      ) : null}
    </div>
  );
}

const PAD_MAX = 80;
const clampPad = (v: string) => Math.min(PAD_MAX, Math.max(0, Math.round(Number(v) || 0)));

function PadBox({ label, value, onChange, className }: { label: string; value: number; onChange: (v: number) => void; className?: string }) {
  return (
    <input
      type="number"
      min={0}
      max={PAD_MAX}
      value={value}
      aria-label={label}
      title={label}
      onChange={(e) => onChange(clampPad(e.target.value))}
      className={cn('border-input bg-background h-8 w-14 rounded-md border px-1 text-center text-sm outline-none focus-visible:ring-2', className)}
    />
  );
}

/** Padding and "show on", the same for every block. */
function CommonFields({ block, update }: { block: Block; update: (patch: Record<string, unknown>) => void }) {
  const t = useTranslations('EmailEditor');
  const base = defaultPad(block.type);
  const pad: Pad = block.pad ?? base;
  const [grouped, setGrouped] = useState(() => pad.top === pad.bottom && pad.left === pad.right && pad.top === pad.left);
  const setPad = (patch: Partial<Pad>) => update({ pad: { ...pad, ...patch } });
  // Linked: one number sets all four sides.
  const setSide = (patch: Partial<Pad>) => setPad(grouped ? (() => { const v = Object.values(patch)[0] ?? 0; return { top: v, right: v, bottom: v, left: v }; })() : patch);
  const show = block.show ?? 'all';
  const pills: { value: Show | 'all'; label: string; icon: React.ReactNode }[] = [
    { value: 'all', label: t('showAll'), icon: <MonitorSmartphone className="size-3.5" /> },
    { value: 'desktop', label: t('showDesktop'), icon: <Monitor className="size-3.5" /> },
    { value: 'mobile', label: t('showMobile'), icon: <Smartphone className="size-3.5" /> },
  ];
  return (
    <>
      {block.type === 'spacer' ? null : (
        <div className="space-y-2 border-t pt-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">{t('padding')}</p>
            <button
              type="button"
              aria-pressed={grouped}
              aria-label={t('padLink')}
              title={t('padLink')}
              onClick={() => setGrouped(!grouped)}
              className={cn('inline-flex size-7 items-center justify-center rounded-md border', grouped ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')}
            >
              {grouped ? <Link2 className="size-4" /> : <Link2Off className="size-4" />}
            </button>
          </div>
          {/* The box is the block: a number on each side says how far the content sits from that edge. */}
          <div className="mx-auto grid w-fit grid-cols-[auto_auto_auto] items-center justify-items-center gap-1.5">
            <span />
            <PadBox label={t('padTop')} value={pad.top} onChange={(v) => setSide({ top: v })} />
            <span />
            <PadBox label={t('padLeft')} value={pad.left} onChange={(v) => setSide({ left: v })} />
            <span aria-hidden className="border-primary/40 bg-primary/5 h-10 w-24 rounded-md border-2 border-dashed" />
            <PadBox label={t('padRight')} value={pad.right} onChange={(v) => setSide({ right: v })} />
            <span />
            <PadBox label={t('padBottom')} value={pad.bottom} onChange={(v) => setSide({ bottom: v })} />
            <span />
          </div>
          {block.pad ? <button type="button" className="text-muted-foreground text-xs underline" onClick={() => update({ pad: undefined })}>{t('useDefault')}</button> : null}
        </div>
      )}
      <div className="space-y-2 border-t pt-3">
        <p className="text-sm font-medium">{t('visibility')}</p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('visibility')}>
          {pills.map((p) => (
            <button key={p.value} type="button" role="radio" aria-checked={show === p.value} onClick={() => update({ show: p.value === 'all' ? undefined : p.value })} className={cn('flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs', show === p.value ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')}>
              {p.icon}
              {p.label}
            </button>
          ))}
        </div>
        <p className="text-muted-foreground text-xs">{t('visibilityHint')}</p>
      </div>
    </>
  );
}

export function Properties({ block, update, style }: { block: Block; update: (patch: Record<string, unknown>) => void; style: PageStyle }) {
  return (
    <>
      <BlockFields block={block} update={update} style={style} />
      <CommonFields key={block.id} block={block} update={update} />
    </>
  );
}
