'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { useTranslations } from 'next-intl';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragOverEvent, type DragStartEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Clapperboard, Code2, Copy, ShoppingBag, GripVertical, Heading1, ImageIcon, Loader2, Menu, Minus, MoveVertical, MousePointerClick, Redo2, Share2, Star, Trash2, Type, Undo2, Monitor, Smartphone, X } from 'lucide-react';
import { toast } from 'sonner';

import { AiFineTune } from '@/components/templates/ai-fine-tune';
import { AiTextAssist } from '@/components/templates/ai-text-assist';
import { VariableDialog } from '@/components/templates/variable-picker';
import { editorExtensions, Toolbar } from '@/components/templates/simple-email-editor';
import { VariablePicker } from '@/components/templates/variable-picker';
import { ColorField, Field, Properties } from '@/components/templates/block-fields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useAuth } from '@/hooks/use-auth';
import { blockRows, defaultPad, FONTS, MAX_BLOCKS, newBlock, type Block, type BlocksDoc, type BlockType, type FontKey, type PageStyle } from '@/lib/templates/blocks';
import { dropIndex } from '@/lib/templates/drop-index';
import { htmlToText, sanitizeEmailHtml, textToHtml } from '@/lib/templates/html';
import { chipsForDisplay, replaceNthTag, chipsFromHtml, chipsToTags } from '@/lib/templates/variable-chips';
import { SECTIONS, withNewIds } from '@/lib/templates/sections';
import type { SavedBlocks } from '@/lib/templates/saved-blocks';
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


/** What a palette item carries while it is dragged: the blocks it will drop. */
interface PaletteData { make: () => Block[] }
const PALETTE_PREFIX = 'palette:';

/** A palette entry: click adds it after the chosen block, drag drops it where you let go. */
function PaletteItem({ dragId, make, onAdd, disabled, className, children }: { dragId: string; make: () => Block[]; onAdd: () => void; disabled?: boolean; className?: string; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `${PALETTE_PREFIX}${dragId}`, data: { make } satisfies PaletteData, disabled });
  return (
    <button
      ref={setNodeRef}
      type="button"
      disabled={disabled}
      onClick={onAdd}
      style={{ transform: CSS.Translate.toString(transform), zIndex: isDragging ? 50 : undefined }}
      className={cn('hover:bg-muted bg-card relative cursor-grab touch-none rounded-lg border text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50', isDragging && 'shadow-lg ring-primary/40 opacity-90 ring-2', className)}
      {...attributes}
      {...listeners}
    >
      {children}
    </button>
  );
}

function CanvasEnd({ children, show }: { children: React.ReactNode; show: boolean }) {
  const { setNodeRef } = useDroppable({ id: 'canvas-end' });
  return (
    <div ref={setNodeRef} className="min-h-12">
      {show ? <div className="bg-primary mx-4 h-0.5 rounded" /> : null}
      {children}
    </div>
  );
}

type TextBlock = Extract<Block, { type: 'text' }>;

/** A text block while it is being written: the real editor, set in the block's own font, size, colour and padding. */
function InlineTextEditor({ block, style, onHtml, onReady, onDone, onEditVariable }: { block: TextBlock; style: PageStyle; onHtml: (html: string) => void; onReady: (e: Editor | null) => void; onDone: () => void; onEditVariable: (pos: number, tag: string) => void }) {
  const p = block.pad ?? defaultPad('text');
  const editor = useEditor({
    immediatelyRender: false,
    extensions: editorExtensions({ variables: true }),
    content: chipsFromHtml(block.html ?? textToHtml(block.text)),
    autofocus: 'end',
    editorProps: {
      attributes: { class: 'outline-none [&_p]:mt-0 [&_p]:mb-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:text-xl [&_h2]:font-bold [&_h3]:text-lg [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_a]:underline [&_mark]:px-0.5' },
      handleClickOn: (_view, _pos, node, nodePos) => {
        if (node.type.name !== 'variable') return false;
        onEditVariable(nodePos, node.attrs.tag as string);
        return true;
      },
      handleKeyDown: (_view, e) => {
        if (e.key !== 'Escape') return false;
        onDone();
        return true;
      },
    },
    onUpdate: ({ editor: e }) => onHtml(e.isEmpty ? '' : chipsToTags(e.getHTML())),
  });
  useEffect(() => {
    onReady(editor);
    return () => onReady(null);
  }, [editor, onReady]);
  return (
    <div data-inline-editor onPointerDown={(e) => e.stopPropagation()} style={{ padding: `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px`, fontFamily: FONTS[style.font], fontSize: block.size, lineHeight: 1.55, color: block.color || style.textColor, textAlign: block.align, cursor: 'text' }}>
      <EditorContent editor={editor} />
    </div>
  );
}

function SortableBlock({ block, style, selected, device, shift, editing, onSelect, onChip, onEdit, onEditHtml, onEditorReady, onEditDone, onEditVariable, onAiText, onDuplicate, onDelete, disabled }: { block: Block; style: PageStyle; selected: boolean; device: 'desktop' | 'mobile'; shift: boolean; editing: boolean; onSelect: () => void; onChip: (tag: string, nth: number) => void; onEdit: () => void; onEditHtml: (html: string) => void; onEditorReady: (e: Editor | null) => void; onEditDone: () => void; onEditVariable: (pos: number, tag: string) => void; onAiText: (text: string) => void; onDuplicate: () => void; onDelete: () => void; disabled?: boolean }) {
  const t = useTranslations('EmailEditor');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id, disabled: disabled || editing });
  // The same writer that makes the sent email draws the canvas, so what you see is what is sent.
  const rows = useMemo(() => chipsForDisplay(sanitizeEmailHtml(blockRows(block, style, { preview: true })).html), [block, style]);
  const hiddenHere = block.show !== undefined && block.show !== device;
  return (
    <div
      ref={setNodeRef}
      style={{ transform: shift ? CSS.Transform.toString(transform) : undefined, transition: shift ? transition : undefined }}
      className={cn('group relative border-2', disabled ? 'cursor-default' : 'cursor-grab touch-none', selected ? 'border-primary' : 'hover:border-primary/40 border-transparent', isDragging && 'z-10 opacity-60')}
      onClick={(e) => {
        onSelect();
        // One click on a variable chip opens its settings; the block does not go into writing.
        const chip = editing ? null : (e.target as HTMLElement).closest<HTMLElement>('[data-variable]');
        if (!chip || disabled) return;
        const tag = chip.getAttribute('data-variable') ?? '';
        const same = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-variable]')].filter((x) => x.getAttribute('data-variable') === tag);
        onChip(tag, same.indexOf(chip));
      }}
      onDoubleClick={(e) => {
        if (block.type === 'text' && !disabled && !(e.target as HTMLElement).closest('[data-variable]')) onEdit();
      }}
      {...(disabled ? {} : attributes)}
      {...(disabled ? {} : listeners)}
    >
      {editing && block.type === 'text' ? (
        <InlineTextEditor block={block} style={style} onHtml={onEditHtml} onReady={onEditorReady} onDone={onEditDone} onEditVariable={onEditVariable} />
      ) : hiddenHere ? (
        <p className="text-muted-foreground border-muted-foreground/30 mx-6 my-2 rounded border border-dashed px-3 py-2 text-center text-xs">{t(block.show === 'desktop' ? 'hiddenOnMobile' : 'hiddenOnDesktop')}</p>
      ) : (
        // The app's base styles make images blocks and clear table margins, which would undo an email's alignment.
        <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} className="pointer-events-none [&_img]:inline-block [&_table[align=center]]:mx-auto [&_table[align=right]]:ml-auto">
          <tbody dangerouslySetInnerHTML={{ __html: rows || '<tr><td style="padding:12px 24px;color:#9ca3af;font-size:13px;text-align:center">…</td></tr>' }} />
        </table>
      )}
      {selected && !disabled && !editing ? (
        <div className="bg-primary text-primary-foreground absolute -top-3 right-2 z-10 flex items-center gap-0.5 rounded-md px-1 py-0.5 shadow" onPointerDown={(e) => e.stopPropagation()}>
          <span aria-hidden className="p-1"><GripVertical className="size-3.5" /></span>
          {block.type === 'text' || block.type === 'title' ? <AiTextAssist className="text-primary-foreground" getText={() => block.text} onApply={onAiText} /> : null}
          <button type="button" aria-label={t('duplicate')} className="p-1" onClick={(e) => (e.stopPropagation(), onDuplicate())}><Copy className="size-3.5" /></button>
          <button type="button" aria-label={t('delete')} className="p-1" onClick={(e) => (e.stopPropagation(), onDelete())}><Trash2 className="size-3.5" /></button>
        </div>
      ) : null}
    </div>
  );
}

const FONT_LABEL: Record<FontKey, 'fontSans' | 'fontSerif' | 'fontMono'> = { sans: 'fontSans', serif: 'fontSerif', mono: 'fontMono' };

/** Blocks that hold text a tag can go into; their settings mark those boxes with data-personalize. */
const WITH_TEXT: readonly BlockType[] = ['title', 'text', 'button', 'product', 'video', 'html'];
type TextBox = HTMLInputElement | HTMLTextAreaElement;

/** Types into a React-controlled box as a person would, at the cursor or at the end. */
function typeInto(box: TextBox, text: string, atCursor: boolean) {
  const at = atCursor ? (box.selectionStart ?? box.value.length) : box.value.length;
  const end = atCursor ? (box.selectionEnd ?? at) : at;
  const next = box.value.slice(0, at) + text + box.value.slice(end);
  if (box.maxLength > 0 && next.length > box.maxLength) return false;
  const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(box, next);
  box.dispatchEvent(new Event('input', { bubbles: true }));
  box.focus();
  box.setSelectionRange(at + text.length, at + text.length);
  return true;
}

/** The drag and drop editor: blocks on a canvas, a palette on the left, the chosen block's settings on the right. */
export function BlockEmailEditor({ doc, onChange, disabled }: { doc: BlocksDoc; onChange: (doc: BlocksDoc) => void; disabled?: boolean }) {
  const t = useTranslations('EmailEditor');
  const [tab, setTab] = useState<'content' | 'style'>('content');
  const [palette, setPalette] = useState<'blocks' | 'sections' | 'saved'>('blocks');
  const [saved, setSaved] = useState<SavedBlocks[] | null>(null);
  const [saveName, setSaveName] = useState('');
  const [saving, setSaving] = useState(false);
  /** Where a palette item would land right now (the line on the canvas); null when nothing from the palette is being dragged. */
  const [dropAt, setDropAt] = useState<number | null>(null);
  const { canEditSettings } = useAuth();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** The text block being written in place, and its editor (the toolbar above the canvas drives it). */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  /** The chip being edited: where it sits in the text, and its tag. */
  const [varEdit, setVarEdit] = useState<{ pos: number; tag: string } | { blockId: string; tag: string; nth: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [past, setPast] = useState<BlocksDoc[]>([]);
  const [future, setFuture] = useState<BlocksDoc[]>([]);
  const last = useRef({ key: '', at: 0 });
  /** The settings panel, and the text box in it that was used last. */
  const panel = useRef<HTMLDivElement>(null);
  const lastBox = useRef<TextBox | null>(null);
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

  const latest = useRef({ doc, commit });
  useEffect(() => {
    latest.current = { doc, commit };
  });
  // A click anywhere in the editor but the text being written ends the writing (dialogs and menus sit outside it).
  useEffect(() => {
    if (!editingId) return;
    const down = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (!root.current?.contains(el) || el.closest('[data-inline-editor],[data-inline-toolbar]')) return;
      setEditingId(null);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [editingId]);
  /** Keeps the formatted text and its plain text together, one undo step per burst of typing. */
  function writeHtml(id: string, html: string) {
    const { doc: d, commit: c } = latest.current;
    c({ ...d, blocks: d.blocks.map((b) => (b.id === id && b.type === 'text' ? { ...b, html: html || undefined, text: html ? htmlToText(html).slice(0, 5000) : '' } : b)) }, `${id}:html`);
  }
  /** The AI's new words for a block replace its text (formatting goes with the old words). */
  function writeText(b: Block, text: string) {
    commit({ ...doc, blocks: doc.blocks.map((x) => (x.id === b.id && (x.type === 'text' || x.type === 'title') ? ({ ...x, text: x.type === 'title' ? text.replace(/\s+/g, ' ').slice(0, 300) : text.slice(0, 5000), html: undefined } as Block) : x)) });
  }

  const selected = doc.blocks.find((b) => b.id === selectedId) ?? null;
  const st = doc.style;
  const canPersonalize = selected !== null && WITH_TEXT.includes(selected.type);

  /** A tag waiting for a text block's editor to open. */
  const pendingTag = useRef<{ id: string; tag: string } | null>(null);
  const putChip = (e: Editor, tag: string) => e.chain().focus().insertContent({ type: 'variable', attrs: { tag: tag.replace(/^\{\{\s*|\s*\}\}$/g, '') } }).run();
  useEffect(() => {
    const p = pendingTag.current;
    if (!p || !editor || editingId !== p.id) return;
    pendingTag.current = null;
    putChip(editor, p.tag);
  }, [editor, editingId]);

  function personalize(tag: string) {
    // A text block is written on the canvas: open it there (if it is not open) and put the chip at the cursor.
    if (selected?.type === 'text') {
      if (editor && editingId === selected.id) putChip(editor, tag);
      else {
        pendingTag.current = { id: selected.id, tag };
        setEditingId(selected.id);
      }
      return;
    }
    const used = lastBox.current?.isConnected ? lastBox.current : null;
    const box = used ?? panel.current?.querySelector<TextBox>('[data-personalize]');
    // After the dialog has closed and given focus back.
    if (box) requestAnimationFrame(() => void (typeInto(box, tag, box === used) || toast.error(t('personalizeTooLong'))));
  }

  /** Puts blocks at `at` (default: after the chosen block, else the end) and chooses the first. */
  function insertBlocks(blocks: Block[], at?: number) {
    if (!blocks.length || doc.blocks.length + blocks.length > MAX_BLOCKS) return;
    const index = at ?? (selected ? doc.blocks.findIndex((b) => b.id === selected.id) + 1 : doc.blocks.length);
    commit({ ...doc, blocks: [...doc.blocks.slice(0, index), ...blocks, ...doc.blocks.slice(index)] });
    setSelectedId(blocks[0]!.id);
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
  const isPalette = (id: unknown) => String(id).startsWith(PALETTE_PREFIX);

  /** The index a palette item would take: before or after the block under it, or the end of the list. */
  function indexAt(e: DragOverEvent | DragEndEvent): number | null {
    const over = e.over;
    if (!over) return null;
    if (over.id === 'canvas-end') return doc.blocks.length;
    const i = doc.blocks.findIndex((b) => b.id === over.id);
    if (i < 0) return null;
    const moved = e.active.rect.current.translated;
    return moved ? dropIndex(i, over.rect, moved.top + moved.height / 2) : i;
  }
  function dragStart(e: DragStartEvent) {
    setDropAt(null);
    if (!isPalette(e.active.id)) setSelectedId(String(e.active.id));
  }
  function dragOver(e: DragOverEvent) {
    if (isPalette(e.active.id)) setDropAt(indexAt(e));
  }
  function dragEnd(e: DragEndEvent) {
    setDropAt(null);
    if (isPalette(e.active.id)) {
      const at = indexAt(e);
      const make = (e.active.data.current as { make?: () => Block[] } | undefined)?.make;
      if (at !== null && make) insertBlocks(make(), at);
      return;
    }
    if (!e.over || e.active.id === e.over.id) return;
    const from = doc.blocks.findIndex((b) => b.id === e.active.id);
    const to = doc.blocks.findIndex((b) => b.id === e.over!.id);
    if (from >= 0 && to >= 0) commit({ ...doc, blocks: arrayMove(doc.blocks, from, to) });
  }

  useEffect(() => {
    if (palette !== 'saved' || saved !== null) return;
    let cancelled = false;
    void fetch('/api/templates/email/saved', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ saved: SavedBlocks[] }>) : null))
      .catch(() => null)
      .then((d) => !cancelled && setSaved(d?.saved ?? []));
    return () => void (cancelled = true);
  }, [palette, saved]);

  async function saveSelected() {
    if (!selected || !saveName.trim()) return;
    setSaving(true);
    const r = await fetch('/api/templates/email/saved', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: saveName, blocks: [selected] }) }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as { saved?: SavedBlocks } | null;
    setSaving(false);
    if (!r?.ok || !d?.saved) return void toast.error(t('saveFailed'));
    setSaved((list) => (list === null ? null : [d.saved!, ...list]));
    setSaveName('');
    toast.success(t('saveDone'));
  }
  async function removeSaved(item: SavedBlocks) {
    const r = await fetch(`/api/templates/email/saved?id=${item.id}`, { method: 'DELETE' }).catch(() => null);
    if (!r?.ok) return void toast.error(t('saveFailed'));
    setSaved((list) => (list ?? []).filter((x) => x.id !== item.id));
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={dragStart} onDragOver={dragOver} onDragEnd={dragEnd} onDragCancel={() => setDropAt(null)}>
    <div ref={root} className="grid gap-4 lg:grid-cols-[220px_1fr_280px]">
      <div className="space-y-3">
        <SegmentedControl value={tab} onChange={setTab} options={[{ value: 'content', label: t('tabContent') }, { value: 'style', label: t('tabStyle') }]} />
        {tab === 'content' ? (
          <div className="space-y-3">
            <SegmentedControl value={palette} onChange={setPalette} options={[{ value: 'blocks', label: t('paletteBlocks') }, { value: 'sections', label: t('paletteSections') }, { value: 'saved', label: t('paletteSaved') }]} />
            {palette === 'blocks' ? (
              <div className="grid grid-cols-2 gap-2">
                {PALETTE.map(({ type, icon: Icon, label }) => (
                  <PaletteItem key={type} dragId={type} make={() => [newBlock(type)]} onAdd={() => insertBlocks([newBlock(type)])} disabled={disabled} className="flex flex-col items-center gap-1 p-2.5">
                    <Icon className="size-5" />
                    {t(label as 'blockTitle')}
                  </PaletteItem>
                ))}
              </div>
            ) : palette === 'sections' ? (
              <div className="space-y-2">
                {SECTIONS.map((sec) => (
                  <PaletteItem key={sec.id} dragId={`section-${sec.id}`} make={() => sec.build()} onAdd={() => insertBlocks(sec.build())} disabled={disabled} className="block w-full p-3 text-left">
                    {t(sec.label)}
                    <span className="text-muted-foreground mt-0.5 block text-[11px] font-normal">{t('sectionBlocks', { count: sec.build().length })}</span>
                  </PaletteItem>
                ))}
              </div>
            ) : saved === null ? (
              <Loader2 className="text-muted-foreground size-4 animate-spin" />
            ) : saved.length === 0 ? (
              <p className="text-muted-foreground text-xs">{t('savedEmpty')}</p>
            ) : (
              <div className="space-y-2">
                {saved.map((item) => (
                  <div key={item.id} className="group/saved relative">
                    <PaletteItem dragId={`saved-${item.id}`} make={() => withNewIds(item.blocks)} onAdd={() => insertBlocks(withNewIds(item.blocks))} disabled={disabled} className="block w-full p-3 pr-8 text-left">
                      <span className="block truncate">{item.name}</span>
                      <span className="text-muted-foreground mt-0.5 block text-[11px] font-normal">{t('sectionBlocks', { count: item.blocks.length })}</span>
                    </PaletteItem>
                    {canEditSettings ? (
                      <button type="button" aria-label={t('delete')} title={t('delete')} onClick={() => void removeSaved(item)} className="text-muted-foreground hover:text-destructive absolute top-1.5 right-1.5 z-10 rounded p-1 opacity-0 group-hover/saved:opacity-100 focus-visible:opacity-100">
                        <X className="size-3.5" />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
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
            {canEditSettings ? <AiFineTune doc={doc} disabled={disabled} onApply={(next) => commit(next)} /> : null}
            <VariablePicker disabled={disabled || !canPersonalize} title={canPersonalize ? undefined : t('personalizeSelect')} onPick={personalize} />
          </div>
          <SegmentedControl
            className="w-auto"
            value={device}
            onChange={setDevice}
            options={[{ value: 'desktop', label: t('desktop'), icon: <Monitor className="size-4" />, iconOnly: true }, { value: 'mobile', label: t('mobile'), icon: <Smartphone className="size-4" />, iconOnly: true }]}
          />
        </div>
        {editingId && editor ? (
          <div data-inline-toolbar className="bg-background rounded-lg border">
            <Toolbar editor={editor} compact extra={<AiTextAssist getText={() => editor.getText({ blockSeparator: '\n\n' })} onApply={(text) => editor.commands.setContent(textToHtml(text), { emitUpdate: true })} />} />
          </div>
        ) : null}
        <div className="max-h-[calc(100vh-11rem)] overflow-auto rounded-lg border p-4" style={{ backgroundColor: st.background }} onClick={() => setSelectedId(null)}>
          <div className="mx-auto" style={{ width: '100%', maxWidth: device === 'mobile' ? 375 : st.width, backgroundColor: st.contentBackground, borderRadius: 8, padding: '16px 0' }}>
            <SortableContext items={doc.blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
              {doc.blocks.map((b, i) => (
                <div key={b.id} onClick={(e) => e.stopPropagation()}>
                  {dropAt === i ? <div className="bg-primary mx-4 h-0.5 rounded" /> : null}
                  <SortableBlock block={b} style={st} device={device} shift={dropAt === null} selected={b.id === selectedId} editing={b.id === editingId} disabled={disabled} onSelect={() => setSelectedId(b.id)} onChip={(tag, nth) => setVarEdit({ blockId: b.id, tag, nth })} onEdit={() => (setSelectedId(b.id), setEditingId(b.id))} onEditHtml={(html) => writeHtml(b.id, html)} onEditorReady={setEditor} onEditDone={() => setEditingId(null)} onEditVariable={(pos, tag) => setVarEdit({ pos, tag })} onAiText={(text) => writeText(b, text)} onDuplicate={() => duplicate(b)} onDelete={() => remove(b.id)} />
                </div>
              ))}
            </SortableContext>
            <CanvasEnd show={dropAt !== null && dropAt >= doc.blocks.length}>
              {doc.blocks.length === 0 ? <p className="text-muted-foreground px-6 py-10 text-center text-sm">{t('emptyCanvas')}</p> : null}
            </CanvasEnd>
          </div>
        </div>
      </div>

      <div
        ref={panel}
        className="space-y-3"
        onFocus={(e) => {
          if ((e.target as HTMLElement).hasAttribute('data-personalize')) lastBox.current = e.target as unknown as TextBox;
        }}
      >
        {selected ? (
          <>
            <p className="text-sm font-medium">{t(PALETTE.find((p) => p.type === selected.type)!.label as 'blockTitle')}</p>
            <fieldset disabled={disabled} className="space-y-3">
              <Properties block={selected} update={update} style={st} />
            </fieldset>
            {canEditSettings && !disabled ? (
              <div className="space-y-1.5 border-t pt-3">
                <p className="text-sm font-medium">{t('saveBlock')}</p>
                <div className="flex gap-1.5">
                  <Input value={saveName} maxLength={80} placeholder={t('saveName')} onChange={(e) => setSaveName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void saveSelected())} />
                  <Button type="button" variant="outline" disabled={saving || !saveName.trim()} onClick={() => void saveSelected()}>
                    {saving ? <Loader2 className="size-4 animate-spin" /> : null} {t('save')}
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-muted-foreground text-sm">{t('selectBlock')}</p>
        )}
      </div>
    </div>
    <VariableDialog
      open={varEdit !== null}
      onOpenChange={(o) => !o && setVarEdit(null)}
      initialTag={varEdit?.tag ?? ''}
      title={t('editVariable')}
      saveLabel={t('save')}
      onSave={(tag) => {
        if (varEdit && 'blockId' in varEdit) {
          const inner = tag.slice(2, -2).trim();
          commit({ ...doc, blocks: doc.blocks.map((b) => (b.id === varEdit.blockId ? replaceNthTag(b, varEdit.tag, inner, varEdit.nth) : b)) });
          setVarEdit(null);
          return;
        }
        const at = varEdit?.pos;
        if (editor && at !== undefined) editor.chain().focus().command(({ tr }) => (tr.setNodeMarkup(at, undefined, { tag: tag.slice(2, -2).trim() }), true)).run();
        setVarEdit(null);
      }}
    />
    </DndContext>
  );
}
